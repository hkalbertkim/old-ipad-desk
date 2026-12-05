#!/bin/zsh
set -euo pipefail
for name in calendar-bridge music-bridge collector server; do
  label="org.oldipaddesk.$name"
  launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1 || true
  echo "Stopped $label"
done
echo "Local configuration and cached data were left untouched."
