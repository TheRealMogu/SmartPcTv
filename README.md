# SmartPcTv (Salotto)

Smart TV fai da te: home stile Apple TV sul mini PC Debian, controllata dall'iPhone (trackpad e tastiera), con Chrome e i miei adblocker.

- `docs/SPEC.md`: specifica completa (architettura, design, fasi, criteri di accettazione).
- `design/mockup/`: mockup delle schermate (home TV e quattro schermate del telefono), sorgenti `.dc.html` con `canvas.json` come indice.

## Stato

Fase 1 (server e home): fatta. Mancano input (fase 2), app telefono (3), gestione siti e domini dinamici (4), rifinitura e avvio automatico (5).

## Avvio

```
npm install
npm start
```

Avvia il server su `http://127.0.0.1:3000` (solo loopback finché non c'è il token, fase 3) e apre Chrome a schermo intero sulla home `/tv`, con il profilo dedicato `~/.config/salotto/chrome-profile`. Il tuo profilo di tutti i giorni (`~/.config/google-chrome`) non viene usato.

Se Chrome dedicato è già aperto lo riusa. Se lo chiudi, il server lo riapre sulla home entro pochi secondi. Ferma tutto con Ctrl+C nel terminale (Chrome resta aperto).

## Dove stanno i dati

- Siti: `~/.config/salotto/sites.json` (creato al primo avvio con i siti di prova; modificabile a mano, il server lo legge all'avvio).
- Profilo Chrome dedicato: `~/.config/salotto/chrome-profile`.

## Variabili d'ambiente (prove e sviluppo)

| Variabile | Effetto |
|---|---|
| `SALOTTO_DIR` | cartella dati alternativa (siti e profilo Chrome) |
| `SALOTTO_PORT` | porta del server (default 3000) |
| `SALOTTO_NO_CHROME=1` | avvia solo il server |
| `SALOTTO_CHROME` | eseguibile di Chrome (default `google-chrome-stable`) |

## Sviluppo

`npm run typecheck`, `npm test`.
