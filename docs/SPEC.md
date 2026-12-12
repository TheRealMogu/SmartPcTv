# Browser da divano — specifica per Claude Code

Nome provvisorio: **Salotto** (da confermare).

## 1. Obiettivo

Mini PC Debian (GNOME su Wayland) collegato a un monitor/TV. Voglio usarlo come una smart TV dal divano:

- Sul monitor: una home stile Apple TV con icone grandi, una per sito (Disney+, Netflix, ecc.).
- Dall'iPhone 15 Pro: un trackpad a schermo intero più una tastiera, per muovere il cursore, cliccare, scrivere nelle ricerche.
- I siti si aprono in **Google Chrome normale**, con un profilo dedicato dove ho già i miei 3 adblocker dallo store. Non si sostituisce il browser, lo si comanda da fuori.
- Tutto in locale, nulla pubblicato su internet.
- Aggiungere, togliere, rinominare e riordinare i siti deve essere possibile da interfaccia (telefono o PC), senza toccare codice.

## 2. Fuori scopo per la v1

- Telecomando a frecce (si valuta dopo).
- Account utente, cloud, app native iOS.
- Raccomandazioni di contenuti, locandine, ricerca unificata tra servizi.
- Lancio di app che non siano siti web.

## 3. Prima di toccare qualsiasi cosa

Claude Code deve **prima verificare e riportarmi**, senza installare nulla:

1. Sessione grafica: X11 o Wayland (`echo $XDG_SESSION_TYPE`). Verificato: **Wayland** (GNOME). Il mouse si simula con `ydotool` (vedi 5.3).
2. Versione di Node, percorso di Chrome (`google-chrome` o `google-chrome-stable`), server audio (PipeWire o PulseAudio).
3. Dove si trova il profilo Chrome che uso oggi, per non romperlo.
4. IP del mini PC in LAN e se ha già servizi sulle porte che vuoi usare.

Poi mi propone il piano e aspetta il via.

## 4. Architettura

```
iPhone (PWA)  --WebSocket-->  Server locale (Node)  -->  Chrome (profilo dedicato)
                                  |                         ^
                                  |-- /tv  (home) ----------|  (pagina servita dal server)
                                  |-- input OS (cursore, scroll, tasti)
                                  |-- audio (volume)
```

- **Server**: Node 20+, TypeScript, Fastify + `ws`. Un solo processo.
- **Ascolta solo sulla LAN**, mai su internet. Niente porte aperte sul router.
- **Rotte**:
  - `/` app telefono (PWA).
  - `/tv` home sul monitor.
  - `/api/sites` CRUD dei siti.
  - `/api/icon/:id` icona del sito (cache locale).
  - `/ws` canale comandi e aggiornamenti live.
- **Dati**: `~/.config/salotto/sites.json`, scritto in modo atomico. Campi: `id`, `name`, `url`, `iconPath`, `order`, più per i siti a dominio dinamico (5.6): `dynamic` (bool), `lastGoodUrl`, `fallbackUrls[]`, `referencePages[]`, `domainPattern`, `signature`, `lastResolvedAt`.
- **Aggiornamento live**: quando cambio i siti dal telefono, la home sulla TV si aggiorna subito via WebSocket.

## 5. Comportamento

### 5.1 Chrome

- Si avvia con un profilo dedicato: `--user-data-dir=~/.config/salotto/chrome-profile`.
- Gli adblocker li installo io a mano dallo store, una volta sola. Il programma **non** li gestisce e **non** usa modalità headless o flag che disattivano le estensioni.
- Porta di debug solo locale: `--remote-debugging-port=9222` con bind su `127.0.0.1`.
- Si avvia a schermo intero sulla home `/tv`.
- Se Chrome è già aperto, il programma lo riusa; se è chiuso, lo rilancia.

### 5.2 Navigazione

- Clic su un'icona della home: apre il sito **nella stessa scheda** (via DevTools `Page.navigate`).
- Pulsante **Home** del telefono: riporta la scheda su `/tv`.
- Pulsante **Indietro**: `Alt+Freccia sinistra`.
- Ricordare l'ultimo sito aperto non serve in v1.

### 5.3 Mouse, scroll, tastiera

Scelta consigliata, da confermare dopo il punto 3:

- **Cursore e scroll**: input a livello di sistema, così il cursore è un vero cursore visibile su qualunque pagina, anche in video a schermo intero. Wayland (GNOME): `ydotool` (richiede `ydotoold` e permessi su `/dev/uinput`, da configurare in fase 2).
- **Testo scritto dal telefono**: via DevTools `Input.insertText` sulla scheda attiva. Gestisce accenti e caratteri Unicode, cosa che `xdotool type` e `ydotool type` fanno male.
- **Tasti speciali** (Invio, Backspace, Tab, frecce): `Input.dispatchKeyEvent`.
- **Volume**: `wpctl set-volume` (PipeWire) o `pactl` (PulseAudio), a passi del 5%.
- Dimensione del cursore grande (48 px) con `gsettings set org.gnome.desktop.interface cursor-size 48`, per vederlo dal divano.

### 5.4 Trackpad dal telefono

- Un dito che scorre: sposta il cursore, con leggera accelerazione.
- Tocco singolo: clic sinistro.
- Due dita che scorrono: scroll.
- Tocco con due dita: clic destro.
- Doppio tocco: doppio clic.
- Doppio tocco e tieni premuto, poi trascina: trascinamento (barre di scorrimento, slider).
- Eventi inviati a blocchi a circa 60 Hz. Obiettivo: ritardo percepito sotto i 50 ms in LAN.
- Sensibilità regolabile (impostazione semplice, valore salvato).

### 5.5 Sicurezza

- Primo collegamento: la TV mostra un QR code con un token. L'iPhone lo scansiona e salva il token.
- Ogni connessione WebSocket e ogni chiamata `/api` richiede il token.
- Controllo `Origin` sul WebSocket.
- Il token si può rigenerare dalla schermata di gestione.

### 5.6 Siti a dominio dinamico (fin dalla v1, ricerca automatica inclusa)

Alcuni siti cambiano dominio spesso. Per questi, la tessera non apre un indirizzo fisso: al clic il server **risolve l'indirizzo giusto in quel momento**, poi apre quello.

**Impostazione per sito** (toggle "Dominio dinamico" in Nuovo sito e Modifica sito):

- `domainPattern`: espressione che dice com'è fatto il dominio, es. `nomesito\.[a-z]{2,}` (precompilata dal nome).
- `signature`: una o più parole che devono comparire nel titolo o nel testo della pagina vera (es. il nome del sito). Serve a riconoscere il sito giusto.
- `fallbackUrls[]`: indirizzi alternativi che aggiungo io a mano.
- `referencePages[]`: pagine esterne che tengono aggiornato l'elenco dei domini (opzionali).

**Algoritmo di risoluzione**, in ordine, ogni passo con timeout breve e verifica della firma:

1. `lastGoodUrl`. Se risponde (HTTP < 400) e la firma combacia: apri.
2. `fallbackUrls[]`, provati in parallelo.
3. `referencePages[]`: scarica la pagina, estrai i link che combaciano con `domainPattern`, provali in parallelo.
4. **Scoperta automatica**, in due moduli separati e sostituibili:
   - Sondaggio dei domini: prende il nome base e prova in parallelo le estensioni più comuni (`.com`, `.net`, `.org`, `.io`, `.to`, `.cc`, `.me`, `.one`, `.club`, `.top`, `.xyz`, `.it`, `.so`, `.tv`, e simili, lista in un file di configurazione). Prima DNS, poi richiesta HTTP.
   - Ricerca web: interroga un motore di ricerca (provider configurabile, di default una pagina HTML pubblica) con il nome del sito, estrae i domini che combaciano con `domainPattern`, li prova. Questo modulo è fragile per natura: deve fallire in silenzio e non bloccare mai gli altri.
5. Nessun candidato valido: mostra errore chiaro (vedi 7) e lascia aprire a mano un indirizzo.

**Regole di sicurezza**, non negoziabili:

- Un candidato è accettato **solo se** la firma combacia. Niente apertura di domini a caso (rischio cloni e pagine truffa).
- Dopo una risoluzione riuscita: aggiorna `lastGoodUrl` e `lastResolvedAt`, e salva il nuovo dominio.
- Se il dominio è cambiato rispetto all'ultimo, notifica sulla TV per qualche secondo: "Indirizzo aggiornato: …".
- Tutte le richieste di risoluzione partono dal mini PC, con timeout totale di 10 s, massimo 20 richieste in parallelo, `User-Agent` normale.
- Risultati in cache per 10 minuti, per non rifare la ricerca a ogni clic.

**Durante la ricerca**: la tessera mostra un piccolo indicatore e la scritta "Cerco l'indirizzo giusto…". Il telefono può sempre annullare con Indietro.

**Gestione**: nella schermata del sito, sezione "Indirizzi" con l'indirizzo attuale, la lista di riserva modificabile, il pulsante "Cerca ora" e l'ora dell'ultimo aggiornamento.

## 6. Design

Stile: **Apple, minimale, scuro**. Niente gradienti decorativi, niente glow esagerati, niente emoji, niente aspetto "da template AI". Solo superfici piatte, tipografia pulita, un solo colore d'accento.

### 6.1 Token

| Token | Valore |
|---|---|
| Sfondo | `#0B0B0D` |
| Superficie | `#1C1C1E` |
| Bordo | `#2C2C2E` |
| Testo | `#F5F5F7` |
| Testo secondario | `#98989F` |
| Testo terziario | `#8E8E93` |
| Accento (configurabile) | `#0071E3` |
| Link su scuro | `#4DA3FF` |
| Successo | `#30D158` |
| Distruttivo | `#FF6961` |
| Font | Inter, poi `-apple-system`, `system-ui` |

L'accento deve stare in una sola variabile CSS. Testo bianco su accento: rapporto di contrasto almeno 4.5:1.

### 6.2 Home TV (`/tv`)

Progettata a 1920×1080 e scalata in proporzione (deve restare corretta anche a 4K).

- Margini: 160 px ai lati, 64 px sopra. Nulla nel 5% esterno dello schermo.
- Barra in alto: a sinistra il nome (`Salotto`, 30 px, 600). A destra un pallino verde con "iPhone collegato" (26 px, secondario) e l'ora (34 px, 500).
- Sotto: nome del sito in focus (64 px, 700, letter-spacing -0.03em) e il suo dominio (28 px, secondario).
- Griglia: 5 colonne, gap 40 px. Tessera 288×180, raggio 22 px, nome sotto (28 px, centrato).
- Ultima tessera sempre "Aggiungi": bordo tratteggiato 3 px, icona +.
- **Focus** (cursore sopra la tessera): scala 1.08, ombra `0 28px 56px rgba(0,0,0,.65)`, anello bianco 4 px, nome in bianco e 600. Transizione 180 ms. Il titolo in alto segue la tessera in focus. Rispettare `prefers-reduced-motion`.
- In basso, hint fisso: "Muovi il dito sul telefono · Tocca per aprire" (26 px, terziario).
- Icone: favicon o apple-touch-icon del sito, ritagliate nella tessera. Se manca, monogramma (iniziali, 64 px, 600) su un colore scuro opaco. **Niente loghi disegnati a mano.**
- Oltre 10 siti: la griglia scorre in verticale, la riga in focus resta visibile.

### 6.3 Telefono (PWA, 390×844 di riferimento)

PWA a schermo intero (`display: standalone`), tema scuro, aree sicure rispettate, nessun zoom accidentale. Mantenere lo schermo acceso mentre l'app è aperta (Wake Lock). Bersagli touch almeno 44 px.

**Schermata Trackpad** (principale)

- Intestazione: pallino verde con "Salotto · connesso" a sinistra, pulsante tondo 44 px con icona griglia a destra (apre la gestione siti).
- Trackpad: occupa tutto lo spazio libero, superficie `#1C1C1E`, raggio 28 px, bordo 1 px. In basso tre righe di aiuto (14 px): "Un dito: muovi il cursore", "Tocca: clic", "Due dita: scorri la pagina".
- Barra in basso, 5 pulsanti tondi da 52 px con etichetta da 11 px: Indietro, Home, **Tastiera** (colore accento), Vol −, Vol +.

**Schermata Tastiera**

- Si apre dal pulsante Tastiera. Intestazione con "Fine" a destra.
- Campo di testo grande (56 px) e pulsante "Invia" (80 px, accento). Ogni carattere digitato arriva subito nel campo attivo sulla TV (modalità live), "Invia" manda Invio.
- Sotto, trackpad ridotto sempre attivo, così posso cliccare nel campo giusto.
- Tastiera di iOS in basso.

**Schermata Gestione siti**

- Titolo "I miei siti" (32 px, 700), "Fine" a destra.
- Lista in una superficie arrotondata: maniglia di trascinamento, icona 40 px, nome e dominio, pulsante rimuovi (rosso, con conferma).
- Riordino con trascinamento, effetto immediato sulla TV.
- Pulsante grande "Aggiungi sito" in basso.

**Schermata Nuovo sito**

- Anteprima icona 112 px, scritta "Icona presa in automatico dal sito".
- Campi Nome e Indirizzo. Se scrivo solo il dominio, il programma aggiunge `https://`.
- Se l'icona non si trova, monogramma. Pulsante "Salva".
- Sotto i campi, interruttore "Dominio dinamico". Se acceso, compaiono Firma, Indirizzi di riserva e Pagine di riferimento (campi avanzati, chiusi di default), come in 5.6.
- Le stesse schermate funzionano anche aperte dal PC con mouse e tastiera (layout fluido, larghezza massima ragionevole).

### 6.4 Testi

Tutta l'interfaccia in italiano.

## 7. Stati ed errori

- Telefono disconnesso: striscia in alto "Riconnessione…", riprova da solo con backoff.
- TV senza telefono collegato: pallino grigio, "Nessun telefono collegato".
- Sito non raggiungibile: Chrome mostra il suo errore; Home e Indietro devono funzionare comunque.
- Dominio dinamico non risolto: sulla TV "Non trovo l'indirizzo giusto", sul telefono i pulsanti "Riprova" e "Modifica indirizzi". Niente apertura di indirizzi non verificati.
- Se Chrome si chiude, il server lo riapre sulla home.

## 8. Avvio automatico

- Servizio `systemd --user` per il server, con restart automatico.
- Chrome parte all'avvio della sessione GNOME sulla home `/tv` a schermo intero, tramite file `.desktop` in `~/.config/autostart`.
- Script `install.sh` ripetibile e un `README` breve con: come rigenerare il token, dove sta `sites.json`, come aggiornare.

## 9. Fasi di lavoro

Ogni fase si chiude con una verifica che posso fare io.

1. **Server e home**: server, `/tv` con siti di prova da `sites.json`, avvio di Chrome col profilo dedicato.
2. **Input**: cursore, clic, scroll, testo, tasti, volume. Prova con un sito vero.
3. **App telefono**: trackpad, tastiera, collegamento con token e QR.
4. **Gestione siti e domini dinamici**: aggiungi, rimuovi, riordina, icone automatiche, aggiornamento live sulla TV, risoluzione dinamica completa (5.6) con ricerca automatica.
5. **Rifinitura**: avvio automatico, errori, riconnessione, README.

## 10. Criteri di accettazione

- Dal divano apro Disney+, cerco un titolo scrivendo col telefono e avvio il video senza toccare il PC.
- I miei 3 adblocker sono attivi nel Chrome lanciato dal programma.
- Ritardo del cursore non fastidioso in LAN.
- Aggiungo un sito dal telefono e compare subito sulla TV, con icona.
- Dopo un riavvio del mini PC, tutto riparte da solo sulla home.
- Nessuna porta raggiungibile da fuori la LAN, nessun accesso senza token.
- Un sito a dominio dinamico, con il suo vecchio indirizzo non più valido, si apre comunque sul dominio giusto in meno di 10 s, e non apre mai un dominio la cui firma non combacia.

## 11. Decisioni

Prese: nome **Salotto**, accento **#0071E3**, porta server **3000**, Wayland + `ydotool`, GNOME, siti iniziali = quelli del mockup, Inter in locale (`@fontsource/inter`). Fino alla fase 3 (token) il server risponde solo su `127.0.0.1`.

Ancora aperte (da chiedermi, non da assumere):


- Per i siti dinamici: firma, pagine di riferimento e lista delle estensioni da provare (le fornisco io per ogni sito).
