#!/usr/bin/env bash
# Wake-on-LAN permanente, tramite NetworkManager, sul profilo della connessione via cavo.
#   wol-setup.sh status | apply | restore
# Non riavvia la rete: il valore vale dalla prossima attivazione della connessione
# (riavvio, oppure scollega e ricollega il cavo). Prima serve "Wake on LAN" nel BIOS/UEFI.
# Con un profilo diverso: SALOTTO_WOL_CONNECTION='Nome profilo' wol-setup.sh apply
set -euo pipefail

BACKUP="${SALOTTO_DIR:-$HOME/.config/salotto}/wol-backup.txt"
PROP=802-3-ethernet.wake-on-lan

command -v nmcli >/dev/null || { echo "NetworkManager (nmcli) non c'è: usa il file .link di systemd (vedi README)." >&2; exit 1; }

# Profilo via cavo attivo (primo che trova), a meno che non sia indicato.
conn() {
  if [ -n "${SALOTTO_WOL_CONNECTION:-}" ]; then echo "$SALOTTO_WOL_CONNECTION"; return; fi
  nmcli -t -f NAME,TYPE connection show --active | awk -F: '$2=="802-3-ethernet"{print $1; exit}'
}
NAME=$(conn)
[ -n "$NAME" ] || { echo "Nessuna connessione via cavo attiva. Il Wake-on-LAN funziona solo su Ethernet." >&2; exit 1; }
value() { nmcli -g "$PROP" connection show "$NAME"; }

case "${1:-status}" in
  status)
    echo "Profilo: $NAME"
    echo "wake-on-lan = $(value)   (magic = attivo; default = lo decide il driver)"
    [ -f "$BACKUP" ] && echo "(valore originale salvato: $(cat "$BACKUP"))" || echo "(non modificato da Salotto)"
    ;;
  apply)
    mkdir -p "$(dirname "$BACKUP")"
    [ -f "$BACKUP" ] || value > "$BACKUP"
    nmcli connection modify "$NAME" "$PROP" magic
    echo "Impostato: $NAME -> wake-on-lan = $(value). Vale dalla prossima attivazione della connessione."
    ;;
  restore)
    if [ -f "$BACKUP" ]; then
      nmcli connection modify "$NAME" "$PROP" "$(cat "$BACKUP")"
      rm -f "$BACKUP"
      echo "Ripristinato: $NAME -> wake-on-lan = $(value)."
    else
      echo "Niente da ripristinare (non avevo cambiato nulla)."
    fi
    ;;
  *) echo "uso: $0 status|apply|restore" >&2; exit 2 ;;
esac
