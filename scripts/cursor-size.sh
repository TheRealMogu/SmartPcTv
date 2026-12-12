#!/usr/bin/env bash
# Cursore grande per il divano (GNOME). Reversibile.
#   cursor-size.sh big      salva il valore attuale e imposta 48
#   cursor-size.sh restore  rimette il valore salvato
#   cursor-size.sh status   mostra valore attuale e salvato
set -euo pipefail

SCHEMA=org.gnome.desktop.interface
KEY=cursor-size
SIZE=${SALOTTO_CURSOR_SIZE:-48}
STATE_DIR=${SALOTTO_DIR:-$HOME/.config/salotto}
SAVED=$STATE_DIR/cursor-size.prev

case "${1:-status}" in
  big)
    mkdir -p "$STATE_DIR"
    # Salva l'originale solo la prima volta: "big" ripetuto non lo sovrascrive.
    [[ -f $SAVED ]] || gsettings get "$SCHEMA" "$KEY" > "$SAVED"
    gsettings set "$SCHEMA" "$KEY" "$SIZE"
    echo "cursore: $(gsettings get "$SCHEMA" "$KEY") (prima: $(cat "$SAVED"))"
    ;;
  restore)
    if [[ -f $SAVED ]]; then
      gsettings set "$SCHEMA" "$KEY" "$(cat "$SAVED")"
      rm -f "$SAVED"
    else
      gsettings reset "$SCHEMA" "$KEY"
    fi
    echo "cursore: $(gsettings get "$SCHEMA" "$KEY")"
    ;;
  status)
    echo "attuale: $(gsettings get "$SCHEMA" "$KEY")"
    echo "salvato: $([[ -f $SAVED ]] && cat "$SAVED" || echo '-')"
    ;;
  *)
    echo "uso: $0 big|restore|status" >&2
    exit 2
    ;;
esac
