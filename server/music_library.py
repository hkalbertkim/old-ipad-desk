"""Small, searchable pages over the bridge's complete local Music snapshot."""
import hashlib
import json
import math
from pathlib import Path
import re
import threading
import time
import unicodedata


PID = re.compile(r"[0-9A-Fa-f]{16}")
PAGE_SIZE = 40


def folded(value):
    return unicodedata.normalize("NFKC", value).casefold()


def text(value, fallback=""):
    return value.strip() if isinstance(value, str) and value.strip() else fallback


def number(value, fallback=0):
    return value if type(value) in (int, float) and math.isfinite(value) else fallback


def opaque(kind, parts):
    return kind + hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()[:24]


def read_json(path, limit):
    if path.is_symlink() or path.stat().st_size > limit:
        raise ValueError("Invalid library file")
    data = json.loads(path.read_text())
    if not isinstance(data, dict):
        raise ValueError("Invalid library object")
    return data


class MusicLibrary:
    def __init__(self, ipc, bridge):
        self.ipc = Path(ipc)
        self.bridge = bridge
        self.lock = threading.RLock()
        self.stamp = None
        self.updated_at = None
        self.tracks = {}
        self.albums = {}
        self.artists = {}
        self.playlists = {}
        self.pages = {}
        self.playlist_cache = {}
        self.last_start = {}
        self.load_error = None

    def status(self, name="library-status.json"):
        try:
            return read_json(self.ipc / name, 16384)
        except (OSError, ValueError):
            return {}

    def load(self):
        """Swap all derived collections together after a complete snapshot loads."""
        with self.lock:
            path = self.ipc / "library-index.json"
            try:
                stat = path.stat()
                stamp = (stat.st_mtime_ns, stat.st_size)
                if self.stamp == stamp:
                    return
                source = read_json(path, 100 * 1024 * 1024)
                raw_tracks = source.get("tracks")
                if not isinstance(raw_tracks, list) or len(raw_tracks) > 150000:
                    raise ValueError("The library snapshot is too large or incomplete.")
                tracks, albums, artists = {}, {}, {}
                for position, raw in enumerate(raw_tracks):
                    if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or not PID.fullmatch(raw["id"]):
                        raise ValueError("The library snapshot contains an invalid track.")
                    identifier = raw["id"].upper()
                    if identifier in tracks:
                        raise ValueError("The library snapshot contains duplicate track IDs.")
                    artist = text(raw.get("artist"), "Unknown Artist")
                    album_name = text(raw.get("album"), "Unknown Album")
                    album_artist = text(raw.get("albumArtist")) or ("Various Artists" if raw.get("compilation") is True else artist)
                    album_id = opaque("a", [album_name, album_artist])
                    artist_id = opaque("r", [album_artist])
                    row = {"type": "song", "id": identifier,
                           "name": text(raw.get("name"), "Untitled"),
                           "artist": artist, "album": album_name,
                           "duration": max(0, number(raw.get("duration"))),
                           "albumArtist": album_artist,
                           "discNumber": max(0, int(number(raw.get("discNumber")))),
                           "trackNumber": max(0, int(number(raw.get("trackNumber")))),
                           "_position": position, "_album": album_id}
                    row["_search"] = folded(" ".join([row["name"], artist, album_name, album_artist]))
                    tracks[identifier] = row
                    album = albums.setdefault(album_id, {"type": "album", "id": album_id,
                        "name": album_name, "artist": album_artist, "trackCount": 0,
                        "_artist": artist_id, "_tracks": [],
                        "_search": folded(album_name + " " + album_artist)})
                    album["_tracks"].append(identifier)
                    album["trackCount"] += 1
                    performer = artists.setdefault(artist_id, {"type": "artist", "id": artist_id,
                        "name": album_artist, "albumCount": 0, "trackCount": 0,
                        "_albums": set(), "_search": folded(album_artist)})
                    performer["_albums"].add(album_id)
                    performer["trackCount"] += 1
                if type(source.get("total")) is not int or len(tracks) != source["total"]:
                    raise ValueError("The library snapshot is not complete yet.")
                for album in albums.values():
                    album["_tracks"].sort(key=lambda tid: (
                        tracks[tid]["discNumber"] or 1,
                        tracks[tid]["trackNumber"] or 999999,
                        tracks[tid]["_position"]))
                for performer in artists.values():
                    performer["albumCount"] = len(performer["_albums"])
                playlists = {}
                raw_playlists = source.get("playlists", [])
                if not isinstance(raw_playlists, list):
                    raise ValueError("Invalid playlist metadata.")
                for raw in raw_playlists:
                    if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or not PID.fullmatch(raw["id"]):
                        continue
                    identifier = raw["id"].upper()
                    name = text(raw.get("name"), "Untitled Playlist")
                    playlists[identifier] = {"type": "playlist", "id": identifier, "name": name,
                        "trackCount": max(0, int(number(raw.get("trackCount")))),
                        "_search": folded(name)}
                sort_key = lambda row: (folded(row["name"]), folded(row.get("artist", "")), row["id"])
                self.pages = {"songs": sorted(tracks.values(), key=sort_key),
                              "albums": sorted(albums.values(), key=sort_key),
                              "artists": sorted(artists.values(), key=sort_key),
                              "playlists": sorted(playlists.values(), key=sort_key)}
                self.tracks, self.albums, self.artists, self.playlists = tracks, albums, artists, playlists
                self.updated_at = source.get("updatedAt")
                self.stamp = stamp
                self.playlist_cache = {}
                self.load_error = None
            except FileNotFoundError:
                pass
            except (OSError, ValueError, TypeError, OverflowError) as error:
                self.load_error = str(error)[:160]

    def start(self, action="music.index.start", values=None, key="library", force=False):
        with self.lock:
            now = time.monotonic()
            if not force and now - self.last_start.get(key, -100) < 15:
                return None
            self.last_start[key] = now
        return self.bridge(action, values or {})

    @staticmethod
    def progress(status):
        return {"done": max(0, int(number(status.get("done")))),
                "total": max(0, int(number(status.get("total"))))}

    def playlist_tracks(self, identifier):
        """Read on-demand membership without passing large arrays over HTTP/IPC."""
        with self.lock:
            if identifier in self.playlist_cache:
                return self.playlist_cache[identifier], {"status": "ready"}
            try:
                data = read_json(self.ipc / "playlist-tracks.json", 60 * 1024 * 1024)
                ids = data.get("trackIds")
                fresh = number(data.get("updatedAt")) >= number(self.updated_at)
                if fresh and data.get("playlist") == identifier and isinstance(ids, list) and len(ids) <= 150000:
                    if not all(isinstance(tid, str) and PID.fullmatch(tid) for tid in ids):
                        raise ValueError("Invalid playlist tracks")
                    if len(ids) != data.get("total"):
                        raise ValueError("Incomplete playlist tracks")
                    ids = [tid.upper() for tid in ids]
                    metadata = data.get("tracks")
                    rows = []
                    for position, tid in enumerate(ids):
                        if isinstance(metadata, list) and len(metadata) == len(ids):
                            raw = metadata[position]
                            if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or raw["id"].upper() != tid:
                                raise ValueError("Invalid playlist metadata")
                            row = {"type": "song", "id": tid,
                                   "name": text(raw.get("name"), "Untitled"),
                                   "artist": text(raw.get("artist"), "Unknown Artist"),
                                   "album": text(raw.get("album"), "Unknown Album"),
                                   "duration": max(0, number(raw.get("duration")))}
                            row["_search"] = folded(" ".join([row["name"], row["artist"], row["album"]]))
                            rows.append(row)
                        elif tid in self.tracks:
                            rows.append(self.tracks[tid])
                        else:
                            raise ValueError("Playlist metadata is not ready")
                    if len(self.playlist_cache) >= 30:
                        self.playlist_cache.pop(next(iter(self.playlist_cache)))
                    self.playlist_cache[identifier] = rows
                    return rows, {"status": "ready"}
            except (OSError, ValueError):
                pass
        status = self.status("playlist-status.json")
        if status.get("playlist") != identifier or status.get("status") != "building":
            result = self.start("music.playlistTracks", {"playlist": identifier}, "playlist:" + identifier)
            status = self.status("playlist-status.json")
            if result and not result.get("ok"):
                return None, {"status": "error", "message": result.get("message", "Could not read this playlist.")}
        if status.get("playlist") != identifier:
            status = {"status": "building", "done": 0, "total": self.playlists[identifier]["trackCount"]}
        return None, status

    def query(self, params):
        view = params.get("view", ["albums"])[0]
        if view not in {"albums", "artists", "playlists", "songs"}:
            raise ValueError("Choose Albums, Artists, Playlists, or Songs.")
        try:
            page = max(0, min(100000, int(params.get("page", ["0"])[0])))
        except (TypeError, ValueError):
            raise ValueError("Choose a valid page.")
        query = folded(params.get("q", [""])[0][:200].strip())
        self.load()
        status = self.status()
        if self.stamp is None:
            result = None
            if status.get("status") != "building" or time.time() - number(status.get("updatedAt")) > 120:
                result = self.start()
                status = self.status()
            failed = status.get("status") == "error" or (result and not result.get("ok")) or self.load_error
            return {"ok": True, "status": "unavailable" if failed else "building", "view": view,
                "title": "MP Music Library", "items": [], "page": 0, "pageSize": PAGE_SIZE,
                "totalItems": 0, "totalTracks": 0, "hasMore": False, "updatedAt": None,
                "progress": self.progress(status), "message": (
                    (result or {}).get("message") or status.get("message") or self.load_error or "Preparing your MP Music library…")}
        album_id = params.get("album", [""])[0]
        artist_id = params.get("artist", [""])[0]
        playlist_id = params.get("playlist", [""])[0].upper()
        if sum(bool(item) for item in (album_id, artist_id, playlist_id)) > 1:
            raise ValueError("Choose one library collection.")
        with self.lock:
            title = {"albums": "Albums", "artists": "Artists", "playlists": "Playlists", "songs": "Songs"}[view]
            rows = self.pages[view]
            if album_id:
                album = self.albums.get(album_id)
                if not album or view != "songs":
                    raise ValueError("This album is no longer in the MP library.")
                title = album["name"]
                rows = [self.tracks[tid] for tid in album["_tracks"]]
            elif artist_id:
                performer = self.artists.get(artist_id)
                if not performer or view != "albums":
                    raise ValueError("This artist is no longer in the MP library.")
                title = performer["name"]
                rows = [row for row in self.pages["albums"] if row["id"] in performer["_albums"]]
            elif playlist_id:
                playlist = self.playlists.get(playlist_id)
                if not playlist or view != "songs":
                    raise ValueError("This playlist is no longer in the MP library.")
                title = playlist["name"]
                playlist_rows, playlist_status = self.playlist_tracks(playlist_id)
                if playlist_rows is None:
                    return {"ok": True, "status": "unavailable" if playlist_status.get("status") == "error" else "building",
                        "view": view, "title": title, "items": [], "page": 0, "pageSize": PAGE_SIZE,
                        "totalItems": playlist["trackCount"], "totalTracks": len(self.tracks),
                        "hasMore": False, "updatedAt": self.updated_at,
                        "progress": self.progress(playlist_status),
                        "message": playlist_status.get("message") or "Reading this playlist from MP…"}
                rows = playlist_rows
            if query:
                words = query.split()
                rows = [row for row in rows if all(word in row["_search"] for word in words)]
            total = len(rows)
            page = min(page, max(0, (total - 1) // PAGE_SIZE))
            public = [{key: value for key, value in row.items() if not key.startswith("_")} for row in rows[page * PAGE_SIZE:(page + 1) * PAGE_SIZE]]
            updating = status.get("status") == "building"
            return {"ok": True, "status": "ready", "updating": updating,
                "view": view, "title": title, "items": public,
                "page": page, "pageSize": PAGE_SIZE, "totalItems": total,
                "totalTracks": len(self.tracks), "updatedAt": self.updated_at,
                "hasMore": (page + 1) * PAGE_SIZE < total,
                "progress": self.progress(status),
                "counts": {key: len(value) for key, value in self.pages.items()},
                "message": "Updating your MP Music library…" if updating else ""}

    def album_tracks(self, identifier):
        self.load()
        with self.lock:
            album = self.albums.get(identifier)
            if not album:
                raise ValueError("Choose an album from the MP library.")
            ids = list(album["_tracks"])
            if not 0 < len(ids) <= 5000:
                raise ValueError("This album is too large to queue at once.")
            return ids

    def known_playlist(self, identifier):
        self.load()
        with self.lock:
            return identifier in self.playlists
