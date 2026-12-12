#!/usr/bin/env bash
# Sblocco automatico al risveglio (GNOME): niente blocco schermo, così dopo la sospensione
# il PC torna subito sulla home. Reversibile: i valori di prima si salvano e si rimettono.
#   power-setup.sh apply | restore | status
# Chi ha accesso fisico alla macchina trova la sessione aperta: su un mini PC da salotto va bene.
# Il login automatico di GDM serve solo dopo un riavvio e richiede sudo: vedi README.
set -euo pipefail

BACKUP="${SALOTTO_DIR:-$HOME/.config/salotto}/power-backup.txt"
SCHEMA=org.gnome.desktop.screensaver
KEY=lock-enabled

gsettings() { command gsettings "$@" 2> >(grep -v -e 'GLib-GIO-WARNING' -e '^$' >&2); }
now() { gsettings get "$SCHEMA" "$KEY"; }

case "${1:-status}" in
  apply)
    mkdir -p "$(dirname "$BACKUP")"
    [ -f "$BACKUP" ] || now > "$BACKUP"   # si salva solo la prima volta: così restore torna all'originale
    gsettings set "$SCHEMA" "$KEY" false
    echo "Blocco schermo disattivato (prima: $(cat "$BACKUP"))."
    ;;
  restore)
    if [ -f "$BACKUP" ]; then
      gsettings set "$SCHEMA" "$KEY" "$(cat "$BACKUP")"
      rm -f "$BACKUP"
      echo "Ripristinato: lock-enabled = $(now)."
    else
      echo "Niente da ripristinare (non avevo cambiato nulla)."
    fi
    ;;
  status)
    echo "lock-enabled = $(now)"
    [ -f "$BACKUP" ] && echo "(valore originale salvato: $(cat "$BACKUP"))" || echo "(non modificato da Salotto)"
    ;;
  *) echo "uso: $0 apply|restore|status" >&2; exit 2 ;;
esac
