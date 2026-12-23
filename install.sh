#!/usr/bin/env bash
# Installazione di Salotto per l'utente corrente, su Linux e macOS, dal repository già clonato (mai curl | bash).
# Si può rilanciare quando si vuole: aggiorna le dipendenze e riscrive i file di avvio senza toccare i tuoi dati.
#   ./install.sh                  installa tutto e avvia
#   ./install.sh --dry-run        mostra cosa farebbe, senza cambiare nulla
#   ./install.sh --no-autostart   senza avvio automatico al login
#   ./install.sh --no-start       non avvia Salotto alla fine
#   ./install.sh --uninstall      toglie icona, avvio automatico e servizio (i dati restano)
# Ciò che richiede privilegi (sudo) NON viene eseguito: si stampa alla fine in un unico blocco, da lanciare a mano.
# Su Windows: install.ps1.
set -euo pipefail

DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)
OS=$(uname -s)
PORT=${SALOTTO_PORT:-3000}
AUTO=1
START=1
DRY=0
UNINSTALL=0
for a in "$@"; do
  case "$a" in
    --no-autostart) AUTO=0 ;;
    --no-start) START=0 ;;
    --dry-run) DRY=1 ;;
    --uninstall) UNINSTALL=1 ;;
    *) echo "opzione sconosciuta: $a" >&2; exit 2 ;;
  esac
done

# ---------- aiuti ----------
PRIV=()        # comandi con privilegi, stampati alla fine
NOTES=()       # passi a mano senza privilegi
priv() { PRIV+=("$1"); }
note() { NOTES+=("$1"); }
warn() { echo "! $*"; }
# Esegue un comando (argomenti in elenco, niente shell) o, con --dry-run, lo mostra.
run() { if [ "$DRY" = 1 ]; then printf '  [prova] %s\n' "$*"; else "$@"; fi; }
# Scrive stdin nel file con i permessi dati, o con --dry-run dice solo che lo farebbe.
put() {
  if [ "$DRY" = 1 ]; then printf '  [prova] scriverei %s\n' "$1"; cat >/dev/null; return; fi
  mkdir -p "$(dirname "$1")"
  cat > "$1"
  chmod "$2" "$1"
}
has() { command -v "$1" >/dev/null 2>&1; }
# Node dentro un gestore di versioni o in una cartella temporanea: può sparire, non va nei servizi.
unstable() { case "$1" in */fnm/*|*/fnm_multishells/*|*/.nvm/*|*/.volta/*|*/.asdf/*|*/n/versions/*|/tmp/*|/var/folders/*|*/T/*) return 0 ;; esac; return 1; }
is_private_net() { case "$1" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) return 0 ;; esac; return 1; }

finish() {
  if [ ${#NOTES[@]} -gt 0 ]; then
    echo; echo "== Da fare a mano"
    for n in "${NOTES[@]}"; do echo "  - $n"; done
  fi
  if [ ${#PRIV[@]} -gt 0 ]; then
    echo; echo "== Comandi con privilegi (non eseguiti: copiali e lanciali tu, una volta sola)"
    echo "----8<----"
    for p in "${PRIV[@]}"; do echo "$p"; done
    echo "----8<----"
  fi
}

# ---------- rete locale (solo per la regola del firewall, mai salvata nel repository) ----------
lan_subnet_linux() {
  local dev net
  dev=$(ip -o -4 route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}')
  [ -n "$dev" ] || return 1
  net=$(ip -o -4 route show dev "$dev" scope link 2>/dev/null | awk '$1 ~ /\// { print $1; exit }')
  [ -n "$net" ] && is_private_net "$net" && echo "$net"
}

# Indirizzo IPv4 del PC sulla rete locale (interfaccia della rotta predefinita), per il socket di systemd.
lan_ip_linux() {
  local dev ip
  dev=$(ip -o -4 route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}')
  [ -n "$dev" ] || return 1
  ip=$(ip -o -4 addr show dev "$dev" scope global 2>/dev/null | awk '{ split($4, a, "/"); print a[1]; exit }')
  [ -n "$ip" ] && is_private_net "$ip" && echo "$ip"
}

# Unità del socket di systemd: indirizzi fissati adesso, mai 0.0.0.0; senza rete locale solo 127.0.0.1.
# Con printf e non con un heredoc dentro $( ): la bash 3.2 di macOS non lo legge.
socket_unit() {
  printf '%s\n' "[Unit]" "Description=Salotto: avvio dal telefono" "PartOf=graphical-session.target" "" "[Socket]" \
    "# Indirizzi fissati da install.sh (mai 0.0.0.0). Se l'indirizzo del PC cambia, rilancia ./install.sh." \
    "ListenStream=127.0.0.1:$PORT"
  [ -z "$1" ] || printf '%s\n' "ListenStream=$1:$PORT"
  printf '%s\n' "# Si lega anche se la rete non è ancora pronta all'accesso." "FreeBind=yes" "" "[Install]" "WantedBy=graphical-session.target"
}

# ===================================================================== Linux
linux_paths() {
  APPS=${XDG_DATA_HOME:-$HOME/.local/share}/applications
  AUTOSTART=${XDG_CONFIG_HOME:-$HOME/.config}/autostart
  UNITS=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  ICON="$DIR/public/app/icon-512.png"
  BIN="$HOME/.local/bin"
}

linux_firewall() { # $1 = add | remove
  local fw="" subnet
  if has systemctl && systemctl is-active --quiet firewalld 2>/dev/null; then fw=firewalld
  elif has systemctl && systemctl is-active --quiet ufw 2>/dev/null; then fw=ufw
  fi
  if [ -z "$fw" ]; then echo "nessun firewall attivo (ufw, firewalld): nessuna regola da aggiungere"; return; fi
  if ! subnet=$(lan_subnet_linux); then
    warn "firewall $fw attivo ma nessuna rete locale privata rilevata: regola non preparata (rilancia quando sei in rete)"
    return
  fi
  echo "firewall: $fw, rete locale rilevata: $subnet (porta $PORT solo da lì)"
  if [ "$fw" = ufw ]; then
    if [ "$1" = add ]; then priv "sudo ufw allow from $subnet to any port $PORT proto tcp comment 'Salotto'"
    else priv "sudo ufw delete allow from $subnet to any port $PORT proto tcp"; fi
  else
    local rule="rule family=\"ipv4\" source address=\"$subnet\" port port=\"$PORT\" protocol=\"tcp\" accept"
    if [ "$1" = add ]; then priv "sudo firewall-cmd --permanent --add-rich-rule='$rule' && sudo firewall-cmd --reload"
    else priv "sudo firewall-cmd --permanent --remove-rich-rule='$rule' && sudo firewall-cmd --reload"; fi
  fi
}

linux_uninstall() {
  linux_paths
  run systemctl --user disable --now salotto.socket 2>/dev/null || true
  run systemctl --user disable --now salotto.service 2>/dev/null || true
  run rm -f "$UNITS/salotto.socket" "$UNITS/salotto.service" "$APPS/salotto.desktop" "$AUTOSTART/salotto.desktop"
  DESK=$(xdg-user-dir DESKTOP 2>/dev/null || true); [ -n "$DESK" ] && run rm -f "$DESK/salotto.desktop"
  [ -L "$BIN/salotto" ] && run rm -f "$BIN/salotto"
  run systemctl --user daemon-reload 2>/dev/null || true
  linux_firewall remove
  [ -e /etc/udev/rules.d/70-salotto-uinput.rules ] && priv "sudo rm /etc/udev/rules.d/70-salotto-uinput.rules && sudo udevadm control --reload-rules"
  echo "Disinstallato. I dati in ~/.config/salotto non sono stati toccati."
}

linux_install() {
  linux_paths
  echo "== Controlli"
  local missing=() node_ok=1
  if ! has node; then node_ok=0; elif [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then node_ok=0; fi
  if [ "$node_ok" = 0 ]; then
    warn "Node.js 22 o più recente non trovato."
    note "Node.js 22: Debian 13 ha la 20. Installa la 22 dai pacchetti ufficiali (nodejs.org o NodeSource) e rilancia ./install.sh. Vedi docs/INSTALLAZIONE.md."
  fi
  has google-chrome-stable || { warn "Google Chrome non trovato (google-chrome-stable)."; priv "cd /tmp && wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt install ./google-chrome-stable_current_amd64.deb"; }
  has ydotool || { warn "ydotool non trovato: il trackpad non muoverà il cursore."; missing+=(ydotool); }
  has wpctl || { warn "wpctl non trovato: i pulsanti del volume non funzioneranno."; missing+=(wireplumber); }
  has python3 || missing+=(python3)
  has curl || missing+=(curl)
  has git || missing+=(git)
  if [ ${#missing[@]} -gt 0 ]; then
    if has apt-get; then priv "sudo apt install ${missing[*]}   # ydotool recente: da trixie-backports (sudo apt install -t trixie-backports ydotool)"
    else note "installa con il gestore di pacchetti del sistema: ${missing[*]}"; fi
  fi
  if [ ! -w /dev/uinput ]; then
    priv "echo 'KERNEL==\"uinput\", TAG+=\"uaccess\"' | sudo tee /etc/udev/rules.d/70-salotto-uinput.rules"
    priv "sudo udevadm control --reload-rules && sudo udevadm trigger"
  fi
  [ "$node_ok" = 1 ] || { finish; exit 1; }

  # npm del servizio: percorso stabile (mai quello di fnm/nvm, che cambia a ogni shell).
  NPM=$(command -v npm)
  if unstable "$NPM"; then
    if [ -x /usr/bin/npm ]; then warn "npm in $NPM può sparire: il servizio userà /usr/bin/npm"; NPM=/usr/bin/npm
    else warn "npm in $NPM può sparire (gestore di versioni): installa Node 22 di sistema, o il servizio smetterà di partire"; fi
  fi

  echo "== Dipendenze"
  ( cd "$DIR" && run "$NPM" ci --no-audit --no-fund )
  [ -f "$ICON" ] || run python3 "$DIR/scripts/make-icons.py" "$DIR/public/app"

  echo "== Icona nel menu"
  put "$APPS/salotto.desktop" 644 <<DESKTOP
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
  # Copia sul desktop, se c'è una cartella Scrivania. GNOME non mostra le icone senza un'estensione.
  DESK=$(xdg-user-dir DESKTOP 2>/dev/null || true)
  if [ -n "$DESK" ] && [ -d "$DESK" ] && [ "$DESK" != "$HOME" ]; then
    run cp "$APPS/salotto.desktop" "$DESK/salotto.desktop"
    run chmod +x "$DESK/salotto.desktop"
    run gio set "$DESK/salotto.desktop" metadata::trusted true 2>/dev/null || true
  fi
  run update-desktop-database "$APPS" 2>/dev/null || true
  if [ -d "$BIN" ] && [ ! -e "$BIN/salotto" ]; then run ln -s "$DIR/scripts/salotto" "$BIN/salotto"; fi

  # Node del servizio: accanto a npm (stesso percorso stabile). Il servizio avvia Node direttamente, non
  # `npm start`: così riceve i socket di systemd (npm e tsx li perderebbero per strada).
  NODE=$(dirname "$NPM")/node
  [ -x "$NODE" ] || NODE=$(command -v node)

  echo "== Servizio utente"
  put "$UNITS/salotto.service" 644 <<UNIT
[Unit]
Description=Salotto (home TV e telecomando)
After=graphical-session.target

[Service]
Type=simple
WorkingDirectory=$DIR
Environment=PATH=$(dirname "$NPM"):/usr/local/bin:/usr/bin:/bin
ExecStart=$NODE --import tsx src/main.ts
# Riparte se si ferma da solo. "Esci da Salotto" esce con codice 0 e non riparte.
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
UNIT

  # Socket: con Salotto fermo, aprire l'app sul telefono lo fa partire. Indirizzi fissati adesso (mai
  # 0.0.0.0): se il router dà al PC un altro indirizzo, il doctor lo segnala e va rilanciato ./install.sh.
  echo "== Avvio dal telefono (socket di systemd)"
  local lan old_sock=""
  lan=$(lan_ip_linux || true)
  [ -f "$UNITS/salotto.socket" ] && old_sock=$(cat "$UNITS/salotto.socket")
  local sock
  sock=$(socket_unit "$lan")
  printf '%s\n' "$sock" | put "$UNITS/salotto.socket" 644
  if [ -n "$lan" ]; then echo "indirizzi: 127.0.0.1 e $lan, porta $PORT"
  else warn "indirizzo di rete locale non trovato: il socket ascolta solo su 127.0.0.1 (il telefono non può avviare Salotto). Rilancia ./install.sh con la rete collegata."; fi
  note "conviene fissare l'indirizzo del PC sul router (prenotazione DHCP): se cambia, l'avvio dal telefono smette di funzionare finché non rilanci ./install.sh (vedi docs/INSTALLAZIONE.md)"
  run systemctl --user daemon-reload
  run systemctl --user enable salotto.socket
  # Il socket non si lega se il servizio tiene già gli stessi indirizzi: si ferma, il socket riparte, e
  # l'avvio qui sotto (o il telefono) fa ripartire Salotto con i socket di systemd.
  if [ "$old_sock" != "$sock" ] || ! systemctl --user is-active --quiet salotto.socket; then
    if systemctl --user is-active --quiet salotto.service; then
      echo "Salotto si riavvia per usare il socket"
      run systemctl --user stop salotto.service
    fi
    run systemctl --user restart salotto.socket || warn "il socket non è partito: vedi systemctl --user status salotto.socket"
  fi
  if systemctl --user cat ydotool.service >/dev/null 2>&1 && ! systemctl --user is-active --quiet ydotool.service; then
    run systemctl --user enable --now ydotool.service
  fi

  echo "== Avvio automatico al login"
  if [ "$AUTO" = 1 ]; then
    put "$AUTOSTART/salotto.desktop" 644 <<DESKTOP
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
    run rm -f "$AUTOSTART/salotto.desktop"
    echo "disattivato"
  fi

  echo "== Firewall"
  linux_firewall add

  note "facoltativi e reversibili (vedi README): npm run cursor:big, npm run shortcut:apply, npm run power:apply"
}

# ===================================================================== macOS
LABEL=it.salotto.server
mac_paths() {
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  APP="$HOME/Applications/Salotto.app"
  LOGS="$HOME/Library/Logs/Salotto"
  BIN="$HOME/.local/bin"
  FW=/usr/libexec/ApplicationFirewall/socketfilterfw
  DOMAIN="gui/$(id -u)"
}

# Node per il LaunchAgent: Homebrew (percorso stabile), mai quello di nvm/fnm.
mac_node() {
  local n
  for n in /opt/homebrew/bin/node /usr/local/bin/node; do [ -x "$n" ] && { echo "$n"; return; }; done
  n=$(command -v node || true)
  [ -n "$n" ] && ! unstable "$n" && { echo "$n"; return; }
  return 1
}

mac_fw_enabled() { [ -x "$FW" ] && "$FW" --getglobalstate 2>/dev/null | grep -qiE 'enabled|State = 1'; }

mac_uninstall() {
  mac_paths
  run launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  run rm -f "$PLIST"
  run rm -rf "$APP"
  [ -L "$BIN/salotto" ] && run rm -f "$BIN/salotto"
  if mac_fw_enabled && NODE=$(mac_node); then priv "sudo $FW --remove \"$NODE\""; fi
  note "permesso Accessibilità: toglilo a mano da Impostazioni di Sistema > Privacy e sicurezza > Accessibilità"
  echo "Disinstallato. I dati in ~/Library/Application Support/Salotto non sono stati toccati."
}

mac_install() {
  mac_paths
  echo "== Controlli"
  if ! has brew; then
    warn "Homebrew non trovato: serve per installare Node e Chrome."
    note "installa Homebrew seguendo https://brew.sh (lo script si lancia da Terminale, non da questo installatore), poi rilancia ./install.sh"
  fi
  has git || note "git: macOS propone gli Strumenti da riga di comando di Xcode al primo uso (xcode-select --install)"
  if ! NODE=$(mac_node) || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    if has brew; then run brew install node; NODE=$(mac_node || true); fi
  fi
  if [ "$DRY" = 1 ] && [ -z "${NODE:-}" ]; then NODE=/opt/homebrew/bin/node; fi
  [ -n "${NODE:-}" ] || { warn "Node.js 22 non disponibile."; finish; exit 1; }
  if [ ! -d "/Applications/Google Chrome.app" ] && [ ! -d "$HOME/Applications/Google Chrome.app" ]; then
    if has brew; then run brew install --cask google-chrome; else note "installa Google Chrome in /Applications"; fi
  fi
  NPM="$(dirname "$NODE")/../lib/node_modules/npm/bin/npm-cli.js"

  echo "== Dipendenze"
  ( cd "$DIR" && run "$NODE" "$NPM" ci --no-audit --no-fund )

  echo "== Servizio (LaunchAgent $LABEL)"
  run mkdir -p "$LOGS"
  local runatload=false; [ "$AUTO" = 1 ] && runatload=true
  # KeepAlive/SuccessfulExit=false: riparte se si ferma da solo; "Esci da Salotto" esce con 0 e resta chiuso.
  put "$PLIST" 644 <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>--import</string>
    <string>tsx</string>
    <string>src/main.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>SALOTTO_SERVICE</key><string>$LABEL</string>
    <key>PATH</key><string>$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><$runatload/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>3</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOGS/salotto.log</string>
  <key>StandardErrorPath</key><string>$LOGS/salotto.log</string>
</dict>
</plist>
PLIST
  run launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  run launchctl bootstrap "$DOMAIN" "$PLIST"

  echo "== Icona (doppio clic)"
  # Una piccola app AppleScript che lancia scripts/salotto-launch. Non ha permessi suoi.
  local esc=${DIR//\\/\\\\}; esc=${esc//\"/\\\"}
  run rm -rf "$APP"
  run mkdir -p "$(dirname "$APP")"
  run osacompile -o "$APP" -e "do shell script quoted form of \"$esc/scripts/salotto-launch\" & \" >/dev/null 2>&1 &\""
  if [ -d "$BIN" ] && [ ! -e "$BIN/salotto" ]; then run ln -s "$DIR/scripts/salotto" "$BIN/salotto"; fi

  echo "== Permesso Accessibilità (mouse)"
  echo "macOS non permette di concederlo da script. Si apre la schermata giusta: premi «+», poi Cmd+Maiusc+G,"
  echo "incolla $NODE, «Apri», e attiva l'interruttore accanto a «node»."
  echo "Se aggiorni Node con Homebrew il permesso può andare perso: ripeti questo passo (npm run doctor lo segnala)."
  run open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
  note "Accessibilità: aggiungi $NODE (vedi sopra)"

  echo "== Firewall"
  if mac_fw_enabled; then
    echo "firewall di macOS attivo: va consentito Node (il firewall di macOS è per app, non per porta)"
    priv "sudo $FW --add \"$NODE\""
    priv "sudo $FW --unblockapp \"$NODE\""
  else
    echo "firewall di macOS spento: nessuna regola necessaria"
  fi
}

# ===================================================================== main
[ "$DRY" = 1 ] && echo "(prova: nessuna modifica, solo ciò che verrebbe fatto)"
case "$OS" in
  Linux) if [ "$UNINSTALL" = 1 ]; then linux_uninstall; finish; exit 0; fi; linux_install ;;
  Darwin) if [ "$UNINSTALL" = 1 ]; then mac_uninstall; finish; exit 0; fi; mac_install ;;
  *) echo "Sistema non supportato da install.sh: $OS (su Windows usa install.ps1)" >&2; exit 2 ;;
esac

if [ "$START" = 1 ]; then
  echo "== Avvio"
  run "$DIR/scripts/salotto-launch"
fi

finish
echo
echo "== Prova finale (un solo comando):"
echo "  npm run doctor"
if [ "$DRY" = 0 ]; then sleep 2; ( cd "$DIR" && npm run -s doctor ) || true; fi
