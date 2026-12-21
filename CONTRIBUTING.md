# Contribuire

Grazie per l'interesse. Il progetto è piccolo: poche regole.

## Prima di iniziare

- Serve Node 22. `npm ci` installa le dipendenze con le versioni esatte.
- Leggi [docs/SICUREZZA.md](docs/SICUREZZA.md) e guarda `design/mockup/`. Se cambi un'interfaccia, aggiorna il mockup.

## Regole

- **Solo locale.** Il server non ascolta mai su `0.0.0.0`.
- **Nessun dato reale nel repository**: né indirizzi IP, né MAC, né domini, né token. Solo segnaposto. Una prova automatica lo controlla.
- **Nessuna configurazione di Dominio dinamico preimpostata.** Le tile iniziali sono servizi pubblici comuni, modificabili; «Dominio dinamico» resta generico e i valori li inserisce l'utente.
- **Non toccare il profilo Chrome personale.** Salotto usa solo `~/.config/salotto/chrome-profile`.
- Interfaccia, documenti e messaggi di commit in italiano.

## Modifiche

1. Crea un ramo e fai commit piccoli.
2. `npm run typecheck` e `npm test` devono passare. Se tocchi lo zoom, lancia anche `SALOTTO_SCHERMO=1 npx tsx --test test/zoom-schermo.test.ts`: apre per circa mezzo minuto un Chrome di prova a schermo intero (di norma è saltata). La prova del telecomando su iPhone (`test/iphone-real.test.ts`) usa WebKit: `npx playwright-core install webkit`, una volta sola; senza, è saltata.
3. Ogni correzione di un difetto porta una prova di regressione.
4. Non riscrivere la storia di un ramo già pubblicato.

Per segnalare un problema di sicurezza, apri una segnalazione senza allegare token o dati personali.
