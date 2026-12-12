#!/usr/bin/env bash
# Installazione di Salotto per l'utente corrente. Si può rilanciare quando si vuole:
# aggiorna le dipendenze e riscrive i file di avvio senza toccare i tuoi dati.
#   ./install.sh                  installa tutto
#   ./install.sh --no-autostart   senza avvio automatico al login
#   ./install.sh --uninstall      toglie icona, avvio automatico e servizio (i dati restano)
set -euo pipefail

DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
APPS=${XDG_DATA_HOME:-$HOME/.local/share}/applications
AUTOSTART=${XDG_CONFIG_HOME:-$HOME/.config}/autostart
UNITS=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
ICON="$DIR/public/app/icon-512.png"
AUTO=1
for a in "$@"; do
  case "$a" in
    --no-autostart) AUTO=0 ;;
    --uninstall) UNINSTALL=1 ;;
    *) echo "opzione sconosciuta: $a" >&2; exit 2 ;;
  esac
done

if [ "${UNINSTALL:-0}" = 1 ]; then
  systemctl --user disable --now salotto.service 2>/dev/null || true
  rm -f "$UNITS/salotto.service" "$APPS/salotto.desktop" "$AUTOSTART/salotto.desktop"
  DESK=$(xdg-user-dir DESKTOP 2>/dev/null || true); [ -n "$DESK" ] && rm -f "$DESK/salotto.desktop"
  systemctl --user daemon-reload 2>/dev/null || true
  echo "Disinstallato. I dati in ~/.config/salotto non sono stati toccati."
  exit 0
fi

echo "== Controlli"
command -v node >/dev/null || { echo "Manca Node.js (serve la versione 22 o più)." >&2; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Node.js troppo vecchio: serve la 22 o più." >&2; exit 1; }
command -v google-chrome-stable >/dev/null || echo "! Google Chrome non trovato (google-chrome-stable): installalo prima di avviare."
command -v ydotool >/dev/null || echo "! ydotool non trovato: il trackpad non muoverà il cursore (vedi README, 'Prerequisiti')."
command -v wpctl >/dev/null || echo "! wpctl non trovato: i pulsanti del volume non funzioneranno."

echo "== Dipendenze"
(cd "$DIR" && npm ci --no-audit --no-fund)
[ -f "$ICON" ] || python3 "$DIR/scripts/make-icons.py" "$DIR/public/app"

echo "== Icona nel menu"
mkdir -p "$APPS"
cat > "$APPS/salotto.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Salotto
Comment=Home TV e telecomando da telefono
Exec=$DIR/scripts/salotto-launch
Icon=$ICON
Terminal=false
Categories=AudioVideo;Video;
StartupNotify=false
DESKTOP
chmod 644 "$APPS/salotto.desktop"
# Copia sul desktop, se c'è una cartella Scrivania. GNOME non mostra le icone senza un'estensione.
DESK=$(xdg-user-dir DESKTOP 2>/dev/null || true)
if [ -n "$DESK" ] && [ -d "$DESK" ] && [ "$DESK" != "$HOME" ]; then
  cp "$APPS/salotto.desktop" "$DESK/salotto.desktop"
  chmod +x "$DESK/salotto.desktop"
  gio set "$DESK/salotto.desktop" metadata::trusted true 2>/dev/null || true
fi
update-desktop-database "$APPS" 2>/dev/null || true

echo "== Servizio utente"
mkdir -p "$UNITS"
NPM=$(command -v npm)
cat > "$UNITS/salotto.service" <<UNIT
[Unit]
Description=Salotto (home TV e telecomando)
After=graphical-session.target

[Service]
Type=simple
WorkingDirectory=$DIR
Environment=PATH=$(dirname "$NPM"):/usr/local/bin:/usr/bin:/bin
ExecStart=$NPM start
# Riparte se si ferma da solo. "Esci da Salotto" esce con codice 0 e non riparte.
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload

echo "== Avvio automatico al login"
if [ "$AUTO" = 1 ]; then
  mkdir -p "$AUTOSTART"
  cat > "$AUTOSTART/salotto.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Salotto
Exec=$DIR/scripts/salotto-launch
Icon=$ICON
Terminal=false
X-GNOME-Autostart-enabled=true
DESKTOP
  echo "attivo ($AUTOSTART/salotto.desktop)"
else
  rm -f "$AUTOSTART/salotto.desktop"
  echo "disattivato"
fi

cat <<'FINE'

Fatto. Per avviare: cerca "Salotto" nel menu delle applicazioni, oppure scripts/salotto-launch.

Passi facoltativi, ognuno reversibile (vedi README):
  npm run cursor:big        cursore grande da divano
  npm run shortcut:apply    scorciatoia Ctrl+Alt+H per la home
  npm run power:apply       niente blocco schermo al risveglio
  npm run wol:apply         Wake-on-LAN permanente sulla scheda via cavo
FINE
