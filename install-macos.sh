#!/usr/bin/env bash
# Vecchio nome dell'installatore per macOS: ora fa tutto install.sh (Linux e macOS), con le stesse opzioni.
# Rispetto alla versione precedente il LaunchAgent riparte solo se Salotto si ferma da solo:
# «Esci da Salotto» resta chiuso (KeepAlive/SuccessfulExit=false invece di KeepAlive=true).
exec "$(cd "$(dirname "$0")" && pwd)/install.sh" "$@"
