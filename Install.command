#!/bin/zsh
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
echo "====================================="
echo "       Old iPad Desk Installer       "
echo "====================================="
echo ""
echo "This installs software on this Mac and serves the iPad only over your trusted LAN."
echo "If you downloaded this project from a source you do not trust, close this window."
echo ""
./scripts/setup-macos.sh
./scripts/start-macos.sh
echo ""
echo "Installation checks complete."
echo "See docs/INSTALL.md if your iPad cannot connect."
echo ""
read -r "?Press Return to close this window..."
