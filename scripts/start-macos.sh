#!/bin/zsh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f config.json || ! -d .venv || ! -d .local-apps ]]; then
  echo "Run ./scripts/setup-macos.sh first." >&2
  exit 1
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Mac required for MP Remote." >&2
  exit 1
fi

mkdir -p logs control-ipc/requests control-ipc/responses calendar-ipc/requests calendar-ipc/responses
chmod 700 control-ipc control-ipc/requests control-ipc/responses calendar-ipc calendar-ipc/requests calendar-ipc/responses
chmod 600 config.json

python3 - "$ROOT" <<'PY'
import json, pathlib, plistlib, sys, os
root = pathlib.Path(sys.argv[1])
cfg = json.loads((root / 'config.json').read_text())
port = cfg['port']
uid = os.getuid()
home = pathlib.Path.home()
agents = home / "Library/LaunchAgents"
agents.mkdir(parents=True,exist_ok=True)
services = [
  ("org.oldipaddesk.server", [str(root/'.venv/bin/python'), '-u', str(root/'server/server.py'), '--config',str(root/'config.json')]),
  ("org.oldipaddesk.collector", [str(root/'.venv/bin/python'), '-u', str(root/'agent/agent_macos.py'), '--config',str(root/'config.json'), '--id','local-mac']),
  ("org.oldipaddesk.music-bridge", ['/usr/bin/open','-W','-g','-a',str(root/'.local-apps/Old iPad Music Bridge.app'),'--args','--ipc-dir',str(root/'control-ipc')]),
  ("org.oldipaddesk.calendar-bridge", ['/usr/bin/open','-W','-g','-a',str(root/'.local-apps/Old iPad Calendar Bridge.app'),'--args','--ipc-dir',str(root/'calendar-ipc')]),
]
for label, argv in services:
    data={'Label':label,'ProgramArguments':argv,'WorkingDirectory':str(root),'RunAtLoad':True,'KeepAlive':True,'StandardOutPath':str(root/'logs'/(label+'.out.log')),'StandardErrorPath':str(root/'logs'/(label+'.err.log'))}
    path=agents/(label+'.plist')
    with path.open('wb') as f:plistlib.dump(data,f)
    print("Generated",path)
PY

for name in server collector music-bridge calendar-bridge; do
  label="org.oldipaddesk.$name"
  plist="$HOME/Library/LaunchAgents/$label.plist"
  launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  echo "Started $label"
done

sleep 2
./scripts/doctor.sh
