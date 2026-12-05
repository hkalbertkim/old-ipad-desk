#!/bin/zsh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [[ ! -f config.json ]]; then
  echo "[FAIL] Missing config.json. Run ./scripts/setup-macos.sh"
  exit 1
fi
python3 - "$ROOT" <<'PY'
import json, pathlib, subprocess, sys, urllib.request
root=pathlib.Path(sys.argv[1])
config=json.loads((root/"config.json").read_text())
port=config.get("port",8090)
print("Old iPad Desk — connection check")
print("Mac runtime:",sys.platform)
for name in ("org.oldipaddesk.server","org.oldipaddesk.collector","org.oldipaddesk.music-bridge","org.oldipaddesk.calendar-bridge"):
    r=subprocess.run(["launchctl","list",name],capture_output=True,text=True)
    print(("OK " if r.returncode==0 else "NOT RUNNING ")+name)
try:
    with urllib.request.urlopen("http://127.0.0.1:%s/healthz"%port,timeout=4) as response:
        print("HTTP health:",response.status)
except Exception as error:
    print("HTTP health failed:",str(error))
print("Open from your iPad on the same Wi-Fi:")
hosts=config.get("control_hosts",[])
for host in hosts:
    if not host.startswith(("127.0.0.1","localhost")):
        print("  Dashboard: http://"+host+"/")
        print("  Remote:    http://"+host+"/control/")
        break
else:
    print("  No LAN address configured. Edit config.json control_hosts.")
print("If Music or Calendar is blank: grant macOS permission on the Mac.")
print("Alarm sound on iOS 9 requires one tap on Enable sound.")
PY
