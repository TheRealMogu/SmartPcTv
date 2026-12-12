# SmartPcTv (Salotto)

Smart TV fai da te: home stile Apple TV sul mini PC Debian, controllata dall'iPhone (trackpad e tastiera), con Chrome e i miei adblocker.

- `docs/SPEC.md`: specifica completa (architettura, design, fasi, criteri di accettazione).
- `design/mockup/`: mockup delle schermate (home TV e quattro schermate del telefono), sorgenti `.dc.html` con `canvas.json` come indice.

## Stato

Fasi 1 (server e home) e 2 (input): fatte. Mancano app telefono (3), gestione siti e domini dinamici (4), rifinitura e avvio automatico (5).

## Avvio

```
npm install
npm start
```

Avvia il server su `http://127.0.0.1:3000` (solo loopback finché non c'è il token, fase 3) e apre Chrome a schermo intero sulla home `/tv`, con il profilo dedicato `~/.config/salotto/chrome-profile`. Il tuo profilo di tutti i giorni (`~/.config/google-chrome`) non viene usato.

Chrome parte sempre con `--password-store=basic`: cookie e password del profilo dedicato sono cifrati con una chiave fissa, non con quella del portachiavi GNOME. Così i login restano validi anche se il portachiavi è bloccato (login automatico, avvio da servizio) o cambia stato tra un avvio e l'altro; con il portachiavi Chrome usa chiavi diverse nei due casi e i login salvati con una non si leggono con l'altra. Contro: la cifratura è debole (stessa chiave per tutti), quindi non salvare nel profilo dedicato password che non vuoi esporre ad altri programmi del tuo utente.

**Passaggio al flag:** i cookie creati prima, con il portachiavi, non sono leggibili e vanno rifatti (login di nuovo nei servizi). Le estensioni restano. Una copia dei vecchi file è in `~/.config/salotto/backup-prima-di-password-store-basic/`.

Se Chrome dedicato è già aperto lo riusa. Se lo chiudi, il server lo riapre sulla home entro pochi secondi. Ferma tutto con Ctrl+C nel terminale (Chrome resta aperto).

## Input (fase 2)

Prerequisiti, una tantum: `ydotool` da `trixie-backports`, regola udev `uaccess` su `/dev/uinput` (`/etc/udev/rules.d/70-salotto-uinput.rules`) e il servizio utente del pacchetto `ydotool.service` attivo (`systemctl --user enable --now ydotool.service`). Il demone usa il socket `$XDG_RUNTIME_DIR/.ydotool_socket` (permessi 0600). Nessun gruppo `input`.

Il cursore è quello vero del sistema (uinput). Il server parla col demone tramite `scripts/uinput-bridge.py` (Node non sa usare socket unix a datagrammi). Testo e tasti passano da DevTools (`Input.insertText`, `Input.dispatchKeyEvent`), il volume da `wpctl`.

Comandi su `/ws` (JSON, campo `type`), provabili da terminale con `npm run send -- <comando>`:

| Comando | Esempio | Effetto |
|---|---|---|
| `move` | `npm run send -- move 100 0` | cursore relativo, pixel |
| `click` | `npm run send -- click` / `click right` | clic sinistro / destro |
| `dblclick` | `npm run send -- dblclick` | doppio clic |
| `drag` | `npm run send -- drag 200 0` | premi, muovi a passi, rilascia |
| `scroll` | `npm run send -- scroll 0 3` | tacche rotellina (positivo = pagina in basso, anche frazioni) |
| `text` | `npm run send -- text "perché è già"` | scrive nel campo attivo |
| `key` | `npm run send -- key Enter` | Enter, Backspace, Tab, Escape, Delete, Space, frecce, Home, End, PageUp, PageDown |
| `volume` | `npm run send -- volume -5` | passi del 5% (default +5), tetto 100% |

Navigazione: `npm run home` e `npm run back` (`POST /api/nav/home` e `/api/nav/back`).

## Tornare alla home dai siti

- **Overlay**: nelle pagine dei siti, portando il cursore sul bordo superiore dello schermo compare una pillola con "Indietro" e "Home". Sparisce dopo 3 secondi (resta finché ci sei sopra) e funziona anche con un video a schermo intero. Non compare sulla home. I pulsanti usano un binding DevTools, non chiamate HTTP dalla pagina del sito.
- Lo script dell'overlay (`src/overlay-inject.js`) viene letto all'avvio del server. Se lo modifichi, riavvia anche Chrome: le schede già aperte tengono la vecchia versione.
- **Scorciatoia GNOME**: `npm run shortcut:apply` crea Ctrl+Alt+H, che porta Chrome sulla home (cambia tasto con `SALOTTO_HOME_KEY='<Super>F12'`). `npm run shortcut:restore` la toglie senza toccare le altre tue scorciatoie. Se il tasto è già usato lo script si ferma e lo dice.
- Tessera "Aggiungi" sulla home: mostra "Si aggiunge dal telefono" (la gestione siti arriva in fase 4).

Cursore grande (GNOME, reversibile): `npm run cursor:big` (salva il valore attuale e imposta 48), `npm run cursor:restore` (lo rimette). `scripts/cursor-size.sh status` mostra i valori.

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
