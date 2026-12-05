"""Automatic local-network remote with fixed actions and private local IPC."""
import argparse
import hashlib
import hmac
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading
import time
import urllib.parse
import uuid

from music_library import MusicLibrary


STATE_LOCK = threading.Lock()


def atomic_json(path, value):
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as stream:
        json.dump(value, stream, ensure_ascii=False, allow_nan=False)
    os.replace(temp, path)


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def new_pin(root, lifetime=3600):
    """Local operator entrypoint. Only the short-lived PIN is printed."""
    path = Path(root) / "control-auth.json"
    with STATE_LOCK:
        state = json.loads(path.read_text()) if path.exists() else {"tokens": []}
        pin = "%06d" % secrets.randbelow(1000000)
        salt = secrets.token_hex(16)
        state["pairing"] = {"salt": salt, "hash": digest(salt + pin),
                            "expires": time.time() + lifetime}
        atomic_json(path, state)
    return pin


class ControlAPI:
    ACTIONS = {"music.open", "music.authorize", "music.toggle", "music.previous",
               "music.next", "music.volume", "music.playTrack", "music.playAlbum",
               "music.playPlaylist", "music.shuffle", "music.repeat", "music.library.refresh",
               "audio.volume", "audio.mute", "app.open", "calendar.authorize", "music.artwork"}
    # Fixed destinations only. New launchers do not alter the Music helper.
    EXTRA_APPS = {
        "hwp": ("HWP", "/Applications/Hancom Office HWP.app", "Hancom Office HWP"),
        "mail": ("Mail", "/System/Applications/Mail.app", "Mail"),
    }
    EXTRA_SITES = {
        "gemini": ("Gemini", "https://gemini.google.com/"),
        "reddit": ("Reddit", "https://www.reddit.com/"),
        "x": ("X", "https://x.com/home"),
        "github": ("GitHub", "https://github.com/"),
        "naver": ("Naver", "https://www.naver.com/"),
        "googlemap": ("Google Map", "https://www.google.com/maps"),
        "navermap": ("Naver Map", "https://map.naver.com/"),
        "coupang": ("Coupang", "https://www.coupang.com/"),
    }
    CHROME_EXECUTABLE = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    APPS = {"music", "chrome", "finder", "keynote", "chatgpt", "claude",
            "youtube", "linkedin", "gongmo"} | set(EXTRA_APPS) | set(EXTRA_SITES)

    def __init__(self, root, config):
        self.root = Path(root)
        self.auth_path = self.root / "control-auth.json"
        self.ipc = self.root / "control-ipc"
        for folder in (self.ipc, self.ipc / "requests", self.ipc / "responses"):
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            os.chmod(folder, 0o700)
        self.hosts = {h.lower() for h in config.get("control_hosts", [])}
        self.port = config.get("port", 8090)
        self.bridge_lock = threading.Lock()
        self.rate_lock = threading.Lock()
        self.attempts = []
        self.connect_attempts = []
        self.last_action = {}
        self.cached = None
        self.cached_at = 0
        self.library = MusicLibrary(self.ipc, self.bridge)
        self.calendar_ipc = self.root / "calendar-ipc"
        for folder in (self.calendar_ipc, self.calendar_ipc / "requests", self.calendar_ipc / "responses"):
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            os.chmod(folder, 0o700)
        self.calendar_lock = threading.Lock()
        self.context_cached = None
        self.context_cached_at = 0

    def reply(self, handler, code, message, error=None, **extra):
        payload = {"ok": code < 400, "message": message}
        if error:
            payload["error"] = error
        payload.update(extra)
        return handler.send(code, payload)

    def valid_origin(self, handler):
        host = handler.headers.get("Host", "").lower()
        if host not in self.hosts:
            return False
        expected = "http://" + host
        origin = handler.headers.get("Origin")
        if origin is not None:
            return origin.lower() == expected
        referer = handler.headers.get("Referer")
        if referer:
            parsed = urllib.parse.urlsplit(referer)
            return (parsed.scheme + "://" + parsed.netloc).lower() == expected
        # Safari 9 and local verification may omit Origin/Referer. The JSON
        # connect request is local-network-only; all controls use a token.
        return True

    def connect(self, handler, data):
        if data:
            return self.reply(handler, 400, "This connection request could not be read.", "bad_request")
        try:
            peer = ipaddress.ip_address(handler.client_address[0])
            if not (peer.is_private or peer.is_loopback) or peer.is_unspecified or peer.is_multicast:
                return self.reply(handler, 403, "Connect to the same local network as MP.", "local_network_required")
        except ValueError:
            return self.reply(handler, 403, "Connect to the same local network as MP.", "local_network_required")
        if self.authorized(handler):
            return self.reply(handler, 200, "Connected to MP.", token=handler.headers.get("X-Control-Token"))
        now = time.time()
        with self.rate_lock:
            self.connect_attempts = [(at, ip) for at, ip in self.connect_attempts if at > now - 60]
            if len(self.connect_attempts) >= 200 or sum(ip == str(peer) for _, ip in self.connect_attempts) >= 30:
                return self.reply(handler, 429, "MP is reconnecting. Please wait a moment.", "rate_limited")
            self.connect_attempts.append((now, str(peer)))
        token = secrets.token_urlsafe(32)
        with STATE_LOCK:
            state = self.read_auth()
            entries = state.get("tokens", [])[-127:]
            entries.append({"hash": digest(token), "created": int(now)})
            state["tokens"] = entries
            atomic_json(self.auth_path, state)
        return self.reply(handler, 200, "Connected to MP.", token=token)

    def read_auth(self):
        if not self.auth_path.exists():
            return {"tokens": []}
        return json.loads(self.auth_path.read_text())

    def authorized(self, handler):
        token = handler.headers.get("X-Control-Token", "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{40,80}", token):
            return False
        wanted = digest(token)
        with STATE_LOCK:
            return any(hmac.compare_digest(wanted, row.get("hash", ""))
                       for row in self.read_auth().get("tokens", []))

    def pair(self, handler, data):
        peer = handler.client_address[0]
        now = time.time()
        with self.rate_lock:
            self.attempts = [(at, ip) for at, ip in self.attempts if at > now - 600]
            if len(self.attempts) >= 20 or sum(ip == peer for _, ip in self.attempts) >= 6:
                return self.reply(handler, 429, "Too many pairing attempts. Please wait before trying again.", "rate_limited")
            self.attempts.append((now, peer))
        pin = data.get("pin")
        if not isinstance(pin, str) or not re.fullmatch(r"[0-9]{6}", pin):
            return self.reply(handler, 400, "Enter the 6-digit pairing code.", "bad_pin")
        with STATE_LOCK:
            state = self.read_auth()
            pairing = state.get("pairing", {})
            if pairing.get("expires", 0) < now:
                return self.reply(handler, 403, "This pairing code has expired. Request a new code.", "pin_expired")
            wanted = digest(pairing.get("salt", "") + pin)
            if not hmac.compare_digest(wanted, pairing.get("hash", "")):
                return self.reply(handler, 403, "The pairing code does not match.", "bad_pin")
            token = secrets.token_urlsafe(32)
            entries = state.get("tokens", [])[-15:]
            entries.append({"hash": digest(token), "created": int(now)})
            state["tokens"] = entries
            atomic_json(self.auth_path, state)
        return self.reply(handler, 200, "This browser is now paired with MP.", token=token)

    def bridge(self, action, values=None):
        if not self.bridge_lock.acquire(timeout=0.2 if action == "state" else 5):
            return {"ok": False, "error": "busy", "message": "MP is processing the previous request."}
        request = response = None
        try:
            identifier = str(uuid.uuid4())
            request = self.ipc / "requests" / (identifier + ".json")
            response = self.ipc / "responses" / (identifier + ".json")
            timeout = 60 if action == "music.authorize" else 8
            payload = {"id": identifier, "action": action, "expiresAt": time.time() + timeout}
            payload.update(values or {})
            atomic_json(request, payload)
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if response.exists():
                    if response.stat().st_size > 32768:
                        raise ValueError("oversize bridge response")
                    value = json.loads(response.read_text())
                    if not isinstance(value, dict) or type(value.get("ok")) is not bool:
                        raise ValueError("invalid bridge response")
                    return value
                time.sleep(0.08)
            return {"ok": False, "error": "bridge_timeout", "message": "Check MP. If a permission dialog is open, respond on MP."}
        except (OSError, ValueError):
            return {"ok": False, "error": "bridge_unavailable", "message": "The MP control service is unavailable. Please try again."}
        finally:
            for file in (request, response):
                if file:
                    try:
                        file.unlink(missing_ok=True)
                    except OSError:
                        pass
            self.bridge_lock.release()

    def extra_application_state(self):
        try:
            result = subprocess.run(["/bin/ps", "-axo", "comm="], capture_output=True,
                                    text=True, timeout=2, check=False)
            running = {line.strip() for line in result.stdout.splitlines()} if result.returncode == 0 else None
        except (OSError, subprocess.SubprocessError):
            running = None
        rows = []
        for identifier, (name, app_path, executable) in self.EXTRA_APPS.items():
            path = Path(app_path) / "Contents" / "MacOS" / executable
            available = path.is_file()
            rows.append({"id": identifier, "name": name, "kind": "app", "available": available,
                         "running": (str(path) in running if running is not None else None) if available else False})
        chrome_available = self.CHROME_EXECUTABLE.is_file()
        for identifier, (name, url) in self.EXTRA_SITES.items():
            rows.append({"id": identifier, "name": name, "kind": "website", "available": chrome_available,
                         "running": False, "url": url, "browser": "Chrome"})
        return rows

    def open_extra_app(self, identifier):
        if identifier in self.EXTRA_APPS:
            name, app_path, executable = self.EXTRA_APPS[identifier]
            if not (Path(app_path) / "Contents" / "MacOS" / executable).is_file():
                return {"ok": False, "error": "app_unavailable", "message": "This app is not installed on MP."}
            command = ["/usr/bin/open", "-a", app_path]
            result = {"ok": True, "app": identifier, "message": "Opened " + name + " on MP."}
        elif identifier in self.EXTRA_SITES:
            name, url = self.EXTRA_SITES[identifier]
            if not self.CHROME_EXECUTABLE.is_file():
                return {"ok": False, "error": "app_unavailable", "message": "Install Google Chrome on MP to open this website."}
            command = ["/usr/bin/open", "-b", "com.google.Chrome", url]
            result = {"ok": True, "app": identifier, "browser": "Chrome", "url": url,
                      "message": "Opened " + name + " in Chrome on MP."}
        else:
            return {"ok": False, "error": "bad_app", "message": "This app is not registered."}
        try:
            opened = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True,
                                    text=True, timeout=5, check=False)
            if opened.returncode == 0:
                return result
        except (OSError, subprocess.SubprocessError):
            pass
        return {"ok": False, "error": "launch_failed", "message": "Could not open " + name + " on MP. Please try again."}

    def state(self, handler):
        age = time.monotonic() - self.cached_at
        if self.cached and (age < 2 or self.bridge_lock.locked() and age < 10):
            return handler.send(200, self.cached)
        result = self.bridge("state")
        if result.get("ok"):
            result = dict(result)
            result["apps"] = list(result.get("apps") or []) + self.extra_application_state()
            self.cached, self.cached_at = result, time.monotonic()
        return handler.send(200 if result.get("ok") else 503, result)

    def calendar_bridge(self, action):
        """Calendar-only IPC preserves the working Music helper and its TCC identity."""
        if action not in {"calendar.context", "calendar.authorize"}:
            return {"ok": False, "error": "bad_calendar_action", "message": "This Calendar action is not supported."}
        if not self.calendar_lock.acquire(timeout=0.2):
            return {"ok": False, "error": "calendar_busy", "message": "Calendar information is updating on MP."}
        request = response = None
        try:
            identifier = str(uuid.uuid4())
            request = self.calendar_ipc / "requests" / (identifier + ".json")
            response = self.calendar_ipc / "responses" / (identifier + ".json")
            atomic_json(request, {"id": identifier, "action": action, "expiresAt": time.time() + 8})
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                if response.exists():
                    if response.stat().st_size > 65536:
                        raise ValueError("oversize Calendar response")
                    value = json.loads(response.read_text())
                    if not isinstance(value, dict) or type(value.get("ok")) is not bool:
                        raise ValueError("invalid Calendar response")
                    return value
                time.sleep(0.08)
            return {"ok": False, "error": "calendar_unavailable", "message": "The MP Calendar service is not responding."}
        except (OSError, ValueError):
            return {"ok": False, "error": "calendar_unavailable", "message": "Could not read the next Calendar event from MP."}
        finally:
            for file in (request, response):
                if file:
                    try:
                        file.unlink(missing_ok=True)
                    except OSError:
                        pass
            self.calendar_lock.release()

    def context(self, handler):
        permission = (self.context_cached or {}).get("calendar", {}).get("permission")
        lifetime = 2 if permission in {"required", "requesting"} else 15
        if self.context_cached and time.monotonic() - self.context_cached_at < lifetime:
            cached = dict(self.context_cached)
            cached["now"] = int(time.time())
            return handler.send(200, cached)
        result = self.calendar_bridge("calendar.context")
        if result.get("ok"):
            self.context_cached, self.context_cached_at = result, time.monotonic()
        else:
            self.context_cached = None
            result = dict(result)
            result["now"] = int(time.time())
            result["calendar"] = {"permission": "unavailable", "nextEvent": None,
                                  "nextUpcomingEvent": None, "upcomingEvents": [],
                                  "message": result.get("message", "Calendar information is unavailable on MP."),
                                  "checkedAt": result["now"], "horizonDays": 7}
        return handler.send(200 if result.get("ok") else 503, result)

    def action(self, handler, data):
        name = data.get("action")
        if not isinstance(name, str) or name not in self.ACTIONS or set(data) - {"action", "value", "app", "track", "album", "playlist", "mode"}:
            return self.reply(handler, 400, "This action is not supported.", "bad_action")
        values = {}
        if name in {"music.volume", "audio.volume", "audio.mute", "music.shuffle"}:
            value = data.get("value")
            high = 1 if name in {"audio.mute", "music.shuffle"} else 100
            if type(value) not in (int, float) or not 0 <= value <= high or value != int(value):
                return self.reply(handler, 400, "The volume value is invalid.", "bad_value")
            values["value"] = int(value)
        if name == "app.open":
            if not isinstance(data.get("app"), str) or data.get("app") not in self.APPS:
                return self.reply(handler, 400, "This app is not registered.", "bad_app")
            values["app"] = data["app"]
        if name == "music.playTrack":
            track = data.get("track")
            if not isinstance(track, str) or not re.fullmatch(r"[0-9A-Fa-f]{16}", track):
                return self.reply(handler, 400, "Choose a valid track from the MP library.", "bad_track")
            values["track"] = track.upper()
            if data.get("playlist") is not None:
                playlist = data["playlist"]
                if not isinstance(playlist, str) or not re.fullmatch(r"[0-9A-Fa-f]{16}", playlist) or not self.library.known_playlist(playlist.upper()):
                    return self.reply(handler, 400, "Choose a song from a valid MP playlist.", "bad_playlist")
                values["playlist"] = playlist.upper()
        if name == "music.playAlbum":
            album = data.get("album")
            if not isinstance(album, str) or not re.fullmatch(r"a[0-9a-f]{24}", album):
                return self.reply(handler, 400, "Choose an album from the MP library.", "bad_album")
            try:
                values["trackIds"] = self.library.album_tracks(album)
            except ValueError as error:
                return self.reply(handler, 400, str(error), "bad_album")
        if name == "music.playPlaylist":
            playlist = data.get("playlist")
            if not isinstance(playlist, str) or not re.fullmatch(r"[0-9A-Fa-f]{16}", playlist) or not self.library.known_playlist(playlist.upper()):
                return self.reply(handler, 400, "Choose a playlist from the MP library.", "bad_playlist")
            values["playlist"] = playlist.upper()
        if name == "music.repeat":
            mode = data.get("mode")
            if not isinstance(mode, str) or mode not in {"off", "all", "one"}:
                return self.reply(handler, 400, "Choose Off, All, or One for repeat.", "bad_value")
            values["mode"] = mode
        # Each volume control has its own small write budget. Coalesced volume
        # taps must not block one another or unrelated playback/launcher actions.
        is_volume = name in {"music.volume", "audio.volume"}
        bucket = name if is_volume else "action"
        key = digest(handler.headers.get("X-Control-Token", "")) + ":" + bucket
        minimum_interval = 0.1 if is_volume else 0.25
        with self.rate_lock:
            now = time.monotonic()
            self.last_action = {k: at for k, at in self.last_action.items() if now - at < 10}
            if now - self.last_action.get(key, 0) < minimum_interval:
                return self.reply(handler, 429, "A request is being processed. Please wait a moment.", "rate_limited",
                                  retryAfterMs=int(minimum_interval * 1000))
            self.last_action[key] = now
        if name == "calendar.authorize":
            self.context_cached = None
            result = self.calendar_bridge(name)
        elif name == "app.open" and (values["app"] in self.EXTRA_APPS or values["app"] in self.EXTRA_SITES):
            result = self.open_extra_app(values["app"])
        elif name == "music.library.refresh":
            with self.library.lock:
                self.library.playlist_cache.clear()
            result = self.library.start(values={"refresh": True}, force=True)
        else:
            result = self.bridge(name, values)
        self.cached = None
        return handler.send(200 if result.get("ok") else 409, result)

    def handle(self, handler, method, path):
        if not self.valid_origin(handler):
            return self.reply(handler, 403, "Open this page using an approved MP address.", "origin_denied")
        if method == "GET":
            if path not in {"/api/control/state", "/api/control/library", "/api/control/context", "/api/control/artwork"}:
                return self.reply(handler, 404, "This page was not found.", "not_found")
            if not self.authorized(handler):
                return self.reply(handler, 401, "Reconnecting to MP…", "unauthorized")
            if path == "/api/control/artwork":
                cover = self.ipc / "artwork-current.jpg"
                try:
                    if cover.is_symlink() or not cover.is_file() or cover.stat().st_size > 800000:
                        return handler.send(404, b"", "text/plain", "no-store")
                    return handler.send(200, cover.read_bytes(), "image/jpeg", "no-store")
                except OSError:
                    return handler.send(404, b"", "text/plain", "no-store")
            if path == "/api/control/context":
                return self.context(handler)
            if path == "/api/control/library":
                try:
                    params = urllib.parse.parse_qs(urllib.parse.urlsplit(handler.path).query, max_num_fields=12)
                    return handler.send(200, self.library.query(params))
                except ValueError as error:
                    return self.reply(handler, 400, str(error), "bad_library_query")
            return self.state(handler)
        if method != "POST" or path not in {"/api/control/connect", "/api/control/pair", "/api/control/action"}:
            return self.reply(handler, 404, "This page was not found.", "not_found")
        if handler.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
            return self.reply(handler, 415, "This request format is not supported.", "bad_content_type")
        if path not in {"/api/control/pair", "/api/control/connect"} and not self.authorized(handler):
            return self.reply(handler, 401, "Reconnecting to MP…", "unauthorized")
        try:
            length = int(handler.headers.get("Content-Length", "0"))
            if not 0 < length <= 2048:
                raise ValueError("invalid length")
            data = json.loads(handler.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("invalid body")
        except (ValueError, UnicodeError):
            return self.reply(handler, 400, "The request could not be read.", "bad_json")
        if path.endswith("/connect"):
            return self.connect(handler, data)
        return self.pair(handler, data) if path.endswith("/pair") else self.action(handler, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Create a short-lived MP remote pairing PIN.")
    parser.add_argument("--new-pin", action="store_true", required=True)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    print(new_pin(args.root))
