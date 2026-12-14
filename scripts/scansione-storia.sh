#!/usr/bin/env bash
# Cerca nella STORIA git (tutti i rami, tutte le righe aggiunte) MAC, IP di reti locali, IPv6 locali e token.
# Non fa parte di `npm test` (la prova automatica guarda solo i file tracciati): va lanciata a mano.
#   bash scripts/scansione-storia.sh
set -u
cd "$(dirname "$0")/.."
out=$(git log --all -p --no-color --format= | grep '^+' | grep -v '^+++' | grep -nE \
  '\b([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b|\b(192\.168|10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]{1,3}\.[0-9]{1,3}\b|\b(fc|fd)[0-9a-fA-F]{2}:[0-9a-fA-F:]+|\bfe[89ab][0-9a-fA-F]:[0-9a-fA-F:]*|(token|secret|password|bearer)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9_-]{24,}["'"'"']' || true)
# Valori d'esempio ammessi (MAC finti, reti usate come vettori di prova).
out=$(printf '%s\n' "$out" | grep -vE '00:00:00:00:00:00|aa:bb:cc:dd:ee:ff|ff:ff:ff:ff:ff:ff' | grep -v '^$' || true)
if [ -z "$out" ]; then echo "OK: nessun riscontro nella storia ($(git rev-list --all --count) commit)"; exit 0; fi
echo "DA CONTROLLARE (righe aggiunte che combaciano; spesso sono vettori di prova):"
printf '%s\n' "$out" | cut -c1-200
exit 1
