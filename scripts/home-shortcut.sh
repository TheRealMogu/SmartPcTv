#!/usr/bin/env bash
# Scorciatoia da tastiera GNOME che porta Chrome sulla home di Salotto.
# Reversibile: tocca solo la propria voce, non le altre scorciatoie personali.
#   home-shortcut.sh apply     crea la scorciatoia (default Ctrl+Alt+H)
#   home-shortcut.sh restore   la rimuove
#   home-shortcut.sh status    mostra lo stato
# Tasto diverso: SALOTTO_HOME_KEY='<Super>F12' home-shortcut.sh apply
set -euo pipefail

LIST_SCHEMA=org.gnome.settings-daemon.plugins.media-keys
LIST_KEY=custom-keybindings
SLOT=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/salotto-home/
ITEM="$LIST_SCHEMA.custom-keybinding:$SLOT"
BINDING=${SALOTTO_HOME_KEY:-<Control><Alt>h}
PORT=${SALOTTO_PORT:-3000}
# GNOME esegue il comando senza shell: niente pipe né variabili.
DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# salotto-api manda il token di "Questo PC" senza metterlo nella riga di comando.
COMMAND="env SALOTTO_PORT=$PORT $DIR/salotto-api POST /api/nav/home"

# gsettings stampa avvisi di GLib sulla traduzione di GWeather (non c'entrano): si tolgono.
gsettings() {
  command gsettings "$@" 2> >(grep -v -e 'GLib-GIO-WARNING' -e '^$' >&2)
}

# Elenco attuale degli slot, uno per riga.
slots() {
  gsettings get "$LIST_SCHEMA" "$LIST_KEY" | python3 -c "import re,sys; print('\n'.join(re.findall(r\"'([^']*)'\", sys.stdin.read())), end='')"
}
# Scrive l'elenco passato su stdin (uno per riga).
write_slots() {
  python3 -c "import sys; v=[l.strip() for l in sys.stdin if l.strip()]; print('[' + ', '.join(repr(x) for x in v) + ']' if v else '@as []')" \
    | xargs -0 -I{} gsettings set "$LIST_SCHEMA" "$LIST_KEY" "{}"
}

case "${1:-status}" in
  apply)
    # Un altro comando già legato a questo tasto? Meglio dirlo che sovrascrivere.
    clash=$(gsettings list-recursively | grep -F "'$BINDING'" | grep -v "$SLOT" || true)
    if [[ -n $clash ]]; then
      echo "il tasto $BINDING è già usato:" >&2
      echo "$clash" >&2
      echo "scegline un altro con SALOTTO_HOME_KEY" >&2
      exit 1
    fi
    gsettings set "$ITEM" name "Salotto: Home"
    gsettings set "$ITEM" command "$COMMAND"
    gsettings set "$ITEM" binding "$BINDING"
    { slots | grep -vxF "$SLOT" || true; echo "$SLOT"; } | write_slots
    echo "scorciatoia attiva: $BINDING -> Home"
    ;;
  restore)
    { slots | grep -vxF "$SLOT" || true; } | write_slots
    gsettings reset "$ITEM" name
    gsettings reset "$ITEM" command
    gsettings reset "$ITEM" binding
    echo "scorciatoia rimossa"
    ;;
  status)
    if slots | grep -qxF "$SLOT"; then
      echo "attiva: $(gsettings get "$ITEM" binding) -> $(gsettings get "$ITEM" command)"
    else
      echo "non attiva"
    fi
    echo "altre scorciatoie personali: $(slots | grep -vcxF "$SLOT" || true)"
    ;;
  *)
    echo "uso: $0 apply|restore|status" >&2
    exit 2
    ;;
esac
