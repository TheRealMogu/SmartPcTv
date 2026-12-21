# Salotto: manuale esteso

> Manuale esteso con i dettagli operativi (funzioni di sistema, dati, variabili d'ambiente). Il [README](../README.md) è la guida breve: dove i due differiscono, vale il README.

Smart TV fai da te: una home in stile smart TV su un PC Linux (GNOME su Wayland) collegato a un monitor o a una TV, controllata dal telefono come trackpad e tastiera. I siti si aprono in un vero Chrome con un profilo dedicato, dove restano i tuoi adblocker. Tutto gira in locale.

- `docs/SPEC.md`: specifica. `docs/ROADMAP.md`: idee per dopo la v1.
- `design/mockup/`: mockup delle schermate.

## Installazione

Prerequisiti, una volta sola (richiedono `sudo`, quindi li fai tu):

| Cosa | Perché |
|---|---|
| Node.js 22 o più (LTS), Google Chrome (`google-chrome-stable`) | il server e il browser |
| `ydotool` da `trixie-backports`, servizio utente `systemctl --user enable --now ydotool.service` | muovere il cursore e cliccare su Wayland |
| regola udev `uaccess` su `/dev/uinput` (`/etc/udev/rules.d/70-salotto-uinput.rules`) | `ydotoold` crea il dispositivo senza essere root. Nessun gruppo `input` |
| `wpctl` (PipeWire) | volume |

Poi:

```
./install.sh
```

Installa le dipendenze, mette **Salotto** nel menu delle applicazioni (e una copia sulla Scrivania, se c'è), crea il servizio utente `salotto.service` e l'avvio automatico al login. È ripetibile: puoi rilanciarlo dopo ogni aggiornamento. `./install.sh --no-autostart` salta l'avvio automatico, `./install.sh --uninstall` toglie tutto (i dati restano).

Gli adblocker li installi tu, una volta, nel Chrome dedicato (si apre da Salotto): lo store delle estensioni funziona normalmente e restano nel profilo `~/.config/salotto/chrome-profile`. Il tuo Chrome di tutti i giorni non viene toccato.

## Uso

- **Avvio**: icona Salotto nel menu, oppure `npm run launch`, oppure `npm start` per vedere i messaggi nel terminale. Chrome si apre a schermo intero sulla home. Un secondo avvio non apre nulla di nuovo: porta in primo piano la home.
- **Collegare il telefono**: al primo avvio la TV mostra da sola una finestra con un QR (valido 5 minuti). Inquadralo con la fotocamera, apri il link e aggiungila alla schermata Home (iPhone: *Condividi → Aggiungi a Home*): da quel momento usi l'icona Salotto, che si ricollega da sola. Se il QR non va, scrivi l'indirizzo mostrato nel browser del telefono e inserisci il codice di 16 caratteri. Il QR ricompare da solo sulla home ogni volta che nessun telefono è collegato (dopo un riavvio Salotto lascia qualche secondo a un telefono già abbinato per ricollegarsi) e si richiude quando un telefono si collega; se lo chiudi, non riappare fino al prossimo avvio o a un nuovo abbinamento. Un altro telefono si abbina da *Impostazioni → Dispositivi → Abbina un altro telefono*.
- **Telecomando**: scorri sulla superficie per spostarti di un passo (bordo bianco su schede e pulsanti), tocca per OK. Sotto: Indietro, Home, Play/Pausa, Tastiera, Mouse, Vol−, Vol+. Con un video in riproduzione o a schermo intero le frecce vanno al player e OK è play/pausa. Per i siti con navigazione propria si attiva *Usa navigazione del sito* nella scheda del sito: le frecce diventano tasti veri.
- **Due dita**: scorrono la pagina subito, con Mouse acceso o spento. Finché due dita sono appoggiate non partono frecce, OK o clic; il dito che resta dopo averne alzato uno non fa un gesto suo.
- **Mouse**: acceso, un dito muove il cursore, tocco = clic, finché non lo spegni. La sensibilità si regola in *Impostazioni → Trackpad*.
- **Tastiera**: scrivi nel campo del telefono, il testo compare subito nella pagina; *Invio* preme Invio e chiude, *Chiudi* lascia il testo.
- **Vibrazione** (iPhone, iOS 18 o successivo): un colpetto a ogni passo, OK e tasto, due al bordo. Si spegne in *Impostazioni → Vibrazione*.
- **Zoom**: ogni sito si apre al livello di partenza (150 % se non lo cambi), perché il testo si legga dal divano. Con un sito aperto, sul telecomando compare «Aa» in un angolo della superficie: apre − , livello e + (90, 100, 110, 125, 150, 175, 200 %), e toccando il numero si torna al predefinito. La TV mostra il nuovo livello per un secondo. Gli stessi − e + sono anche nel pannello *Tastiera*. Il livello vale per il dominio della pagina mostrata, anche se ci sei arrivato con un link, e si ricorda dopo un riavvio. Lo stesso valore si cambia nella scheda del sito. In *Impostazioni → Sistema* sulla TV scegli lo *Zoom di partenza dei siti* e con *Azzera lo zoom dei siti* riporti tutti i domini al livello di partenza. Lo zoom non tocca cookie, login né la pagina aperta (non la ricarica): la pagina si ridispone come con Ctrl+più in Chrome. Sulla home della TV lo zoom è sempre 100 %.
- **Siti** (*Impostazioni → I miei siti*): aggiungi, rinomina, cambia indirizzo, trascina per riordinare, rimuovi. La home sulla TV si aggiorna subito. Le stesse schermate si aprono anche dal PC su `http://127.0.0.1:3000/app` (da questo computer l'abbinamento è automatico).
- **Siti che cambiano dominio**: nel sito attiva *Dominio dinamico* e scrivi la **firma** (parole che compaiono nella pagina vera). Al clic Salotto verifica l'ultimo indirizzo, poi lo storico, gli indirizzi di riserva, le pagine di riferimento e infine prova tutte le estensioni dell'elenco IANA (DNS, poi connessione sulla porta 443, poi pagina e firma). Non apre mai un indirizzo se la firma non combacia. Indietro o Home dal telefono annullano la ricerca. In *Modifica sito → Indirizzi* vedi lo storico e puoi premere *Cerca ora*.
- **Sfondo** (*Impostazioni → Sfondo*): tinte, oppure una foto dal telefono (ridimensionata e ricodificata sul telefono, senza posizione né altri metadati), con sfocatura e oscuramento. L'oscuramento non scende sotto il minimo che garantisce il contrasto 4.5:1 con il testo. L'anteprima si vede in tempo reale sulla TV.
- **Barra della home TV**: a destra tre pulsanti tondi, nell'ordine **QR** (abbina un telefono: QR valido 5 minuti, si chiude con Esc o toccando fuori), **ingranaggio** (apre le impostazioni complete sul PC, `http://127.0.0.1:3000/app`, nella stessa scheda di Chrome: pulsante **Home** in alto per tornare, Esc indietro) e **alimentazione**. Hover o focus mostrano l'etichetta. Le impostazioni sul PC si usano con mouse e tastiera (siti, sfondo, sistema, dispositivi; riordino anche trascinando).
- **Alimentazione**: dal pulsante sulla TV o da *Impostazioni → Sistema*. *Esci da Salotto* chiude solo l'applicazione (server e Chrome dedicato), il PC resta acceso. *Sospendi* e *Spegni il PC* chiedono conferma e usano `systemctl`.
- **Tornare alla home dai siti**: pulsante Home sul telefono, pillola Home/Indietro che compare toccando il bordo alto dello schermo (anche nei video a schermo intero), oppure `npm run shortcut:apply` per la scorciatoia Ctrl+Alt+H.

### Il telefono resta su una pagina bianca

Se Safari carica a lungo e la pagina resta bianca, di solito il telefono non raggiunge il PC:

1. Salotto è attivo? `systemctl --user is-active salotto`
2. Il firewall lascia passare la porta 3000 dalla rete locale? Con ufw: `sudo ufw status`; se manca, `sudo ufw allow from <RETE-LOCALE>/24 to any port 3000 proto tcp comment 'Salotto (solo LAN)'`. Aprire la pagina dal PC stesso non basta come prova: non passa dal firewall.
3. PC e telefono sono sulla stessa rete?

Se invece compare «Salotto non risponde», la pagina è arrivata a metà: controlla che Salotto sia aperto e tocca *Riprova*.

## Sicurezza

Il server ascolta solo su `127.0.0.1` e sull'indirizzo di rete locale del PC (mai su `0.0.0.0`). **Ogni richiesta e ogni WebSocket richiedono il token di un dispositivo abbinato**, anche dal PC, insieme ai controlli su `Host` e `Origin`. Ogni dispositivo ha il suo token: sul server resta solo l'impronta (`~/.config/salotto/devices.json`, permessi 0600). Il telefono lo ottiene col QR (codice valido 5 minuti e una volta sola, messo nel QR dopo il `#`, quindi non viaggia nelle richieste). Il PC ottiene da solo il token di "Questo PC" solo se la richiesta arriva da loopback con Host `127.0.0.1:<porta>`/`localhost:<porta>` e senza Origin estranea; pagine web esterne, DNS rebinding e indirizzi di rete locale non lo ricevono. Dopo troppi tentativi sbagliati l'indirizzo viene bloccato per un minuto.

**Togliere un telefono**: *Impostazioni → Dispositivi → Rimuovi*. **Ripartire da zero**: cancella `~/.config/salotto/devices.json` e `local.token` e riavvia Salotto (sulla TV ricompare il QR).

Gli script locali (`npm run home`, `npm run back`, `npm run send`, scorciatoia Ctrl+Alt+H) usano il token di "Questo PC" in `~/.config/salotto/local.token`.

Altre difese: gli indirizzi dei siti sono solo `http(s)` senza credenziali (controllati alla creazione, alla modifica, alla lettura del file e a ogni apertura); la ricerca dei domini e le icone non possono raggiungere reti private (controllo sull'indirizzo a cui ci si collega, anche dopo i redirect); pagine con CSP restrittiva e intestazioni di sicurezza; i file in `~/.config/salotto/` sono 0600 (cartella 0700); il pulsante Home/Indietro delle pagine usa un canale a nome casuale che accetta solo due parole. Tabella completa dei controlli, con rischi residui, in [docs/SICUREZZA.md](docs/SICUREZZA.md).

La connessione è HTTP in rete locale (niente HTTPS): va bene su una rete di casa fidata. Per lo stesso motivo il blocco dello schermo del telefono con Wake Lock può non essere disponibile: l'app prova comunque a tenere lo schermo acceso con un ripiego.

## Funzioni del sistema (facoltative, reversibili)

Ognuna salva il valore di prima e lo rimette con `restore`.

| Comando | Effetto |
|---|---|
| `npm run cursor:big` / `cursor:restore` | cursore grande (48) per vederlo dal divano |
| `npm run shortcut:apply` / `shortcut:restore` | scorciatoia GNOME Ctrl+Alt+H per la home |
| `npm run power:apply` / `power:restore` / `power:status` | niente blocco schermo al risveglio dalla sospensione |

**Sospendere e risvegliare**: dopo *Sospendi* il telefono mostra "Riconnessione…". Per risvegliare il PC serve il tasto fisico; poi il telefono si ricollega da solo.

**Login automatico** (solo se vuoi che dopo un riavvio il PC arrivi da solo alla home; non serve per la sospensione): in `/etc/gdm3/daemon.conf`, sezione `[daemon]`, `AutomaticLoginEnable=true` e `AutomaticLogin=<tuo utente>`. Richiede `sudo`, quindi non lo fa nessuno script. Chi ha accesso fisico al PC trova la sessione aperta.

## Dati

Tutto in `~/.config/salotto/`:

- `sites.json`: i siti (con storico degli indirizzi per quelli dinamici), scrittura atomica.
- `settings.json`: sensibilità e sfondo. `background.jpg`: foto di sfondo.
- `devices.json` e `local.token`: dispositivi abbinati (solo impronte) e token di Questo PC. `icons/`: icone dei siti. `tlds.txt`: elenco IANA (aggiornato ogni 30 giorni).
- `chrome-profile/`: profilo Chrome dedicato.

Chrome parte sempre con `--password-store=basic`: cookie e password del profilo dedicato sono cifrati con una chiave fissa e non con quella del portachiavi GNOME, così i login restano validi qualunque sia lo stato del portachiavi. Contro: cifratura debole, non salvare nel profilo dedicato password che non vuoi esporre ad altri programmi del tuo utente.

## Aggiornare

Dalla TV: *Impostazioni → Sistema → Aggiornamenti* (passi e limiti nel README). A mano, per esempio se la TV non riparte dopo un aggiornamento:

```
git pull
npm ci            # versioni esatte da package-lock.json (serve Node 22)
./install.sh
systemctl --user restart salotto.service    # oppure Esci da Salotto e riaprilo dall'icona
```

## Variabili d'ambiente (prove e sviluppo)

| Variabile | Effetto |
|---|---|
| `SALOTTO_DIR` | cartella dati alternativa |
| `SALOTTO_PORT` | porta del server (default 3000) |
| `SALOTTO_NO_CHROME=1` | avvia solo il server |
| `SALOTTO_CHROME` | eseguibile di Chrome (default `google-chrome-stable`) |
| `SALOTTO_LAN_IP` | indirizzo di rete da usare per il QR, se ne trova uno sbagliato |
| `SALOTTO_SEARCH_URL` | pagina di ricerca web per i domini dinamici (usa `{q}`) |

## Sviluppo

`npm run typecheck`, `npm test`. L'app del telefono è JavaScript semplice in `public/app/`, la home TV in `public/tv/`: nessun passaggio di build. Le icone della PWA si rigenerano con `npm run icons`.
