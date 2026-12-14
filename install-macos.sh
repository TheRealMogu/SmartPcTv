#!/usr/bin/env bash
# Installazione su macOS: dipendenze e LaunchAgent (avvio al login). NON PROVATO su un Mac vero.
#   ./install-macos.sh               installa
#   ./install-macos.sh --uninstall   toglie l'avvio automatico (i dati restano)
set -euo pipefail
cd "$(dirname "$0")"
LABEL=it.salotto.server
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Disinstallato. I dati in ~/Library/Application Support/Salotto non sono stati toccati."
  exit 0
fi

command -v node >/dev/null || { echo "Serve Node 22 o più." >&2; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Serve Node 22 o più." >&2; exit 1; }
npm ci
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>WorkingDirectory</key><string>$PWD</string>
  <key>ProgramArguments</key><array><string>$(command -v node)</string><string>--import</string><string>tsx</string><string>src/main.ts</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
PLISTEOF
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl kickstart -k "gui/$(id -u)/$LABEL"
echo "Fatto. Concedi il permesso Accessibilità al terminale o a Node: Impostazioni di Sistema, Privacy e sicurezza, Accessibilità."
