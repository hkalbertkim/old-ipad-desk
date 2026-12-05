#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This setup runs on macOS. The iPad only needs Safari." >&2
  exit 1
fi
for cmd in python3 swiftc codesign sips; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 1; }
done

echo "[1/5] Python environment"
if [[ ! -d .venv ]]; then python3 -m venv .venv; fi
.venv/bin/python -m pip install -r requirements-macos.txt

echo "[2/5] Local private configuration"
if [[ ! -f config.json ]]; then
  export OLD_IPAD_DESK_ROOT="$ROOT"
  .venv/bin/python - <<'PY'
import json, os, secrets, subprocess, pathlib
root = pathlib.Path(os.environ["OLD_IPAD_DESK_ROOT"])
data = json.loads((root / "config.example.json").read_text())
data["token"] = secrets.token_urlsafe(40)
data["bind"] = "0.0.0.0"
ip = None
for adapter in ("en0", "en1"):
    p = subprocess.run(["/usr/sbin/ipconfig","getifaddr",adapter],capture_output=True,text=True)
    if p.returncode == 0 and p.stdout.strip():
        ip = p.stdout.strip()
        break
if ip: data["control_hosts"].append(ip + ":8090")
data["servers"] = [{"id":"local-mac","name":"This Mac","site":"Desk"}]
host = subprocess.run(["/bin/hostname","-s"],capture_output=True,text=True).stdout.strip()
if host: data["control_hosts"].append(host + ".local:8090")
path = root / "config.json"
with path.open("x") as f:
    json.dump(data,f,indent=2)
    f.write("\n")
path.chmod(0o600)
print("Created private config.json. Edit your location, timezone and network hosts as needed.")
if ip: print("On your iPad open http://" + ip + ":8090/control/")
else: print("Set your Mac's LAN IPv4 address in control_hosts of config.json.")
PY
else
  echo "Using existing config.json (not overwritten)."
fi

echo "[3/5] Native Music and Calendar helpers"
mkdir -p .local-apps
build_app() {
  local name="$1" dir="$2" exe="$3" frameworks="$4"
  local out="$ROOT/.local-apps/$name.app"
  mkdir -p "$out/Contents/MacOS"
  local -a args
  args=(-O -framework AppKit -framework Foundation)
  for framework in ${(s: :)frameworks}; do args+=(-framework "$framework"); done
  /usr/bin/swiftc "${args[@]}" "$ROOT/$dir/main.swift" -o "$out/Contents/MacOS/$exe"
  cp "$ROOT/$dir/Info.plist" "$out/Contents/Info.plist"
  /usr/bin/codesign --force --sign - "$out" >/dev/null 2>&1
  /usr/bin/codesign --verify "$out"
}
build_app "Old iPad Music Bridge" "bridge" "MPRemoteBridge" "Carbon"
build_app "Old iPad Calendar Bridge" "bridge-calendar" "MPCalendarBridge" "EventKit CryptoKit"

echo "[4/5] Generate local app icons (not redistributed in Git)"
.venv/bin/python scripts/make-icons.py || echo "Some icons were not found; built-in letter fallbacks will be used."

echo "[5/5] Ready"
echo "Run ./scripts/start-macos.sh to start background services."
echo "Never forward port 8090 to the internet. This tool is intended for a trusted LAN."
