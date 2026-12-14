#!/usr/bin/env bash
# Scansione della storia git: vedi scripts/scansione-storia.ts. Exit 0 = completa e pulita, 1 = riscontri, 2 = non eseguibile.
set -eu
cd "$(dirname "$0")/.."
exec npx tsx scripts/scansione-storia.ts
