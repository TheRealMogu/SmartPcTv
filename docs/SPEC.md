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

- **Server**: Node 22+, TypeScript, Fastify + `ws`. Un solo processo.
- **Ascolta solo sulla LAN**, mai su internet. Niente porte aperte sul router.
- **Rotte**:
  - `/` app telefono (PWA).
  - `/tv` home sul monitor.
  - `/api/sites` CRUD dei siti.
  - `/api/icon/:id` icona del sito (cache locale).
  - `/ws` canale comandi e aggiornamenti live.
  - `/api/background` sfondo (5.7 e 6.5): lettura, salvataggio, caricamento foto.
  - `/api/system` stato del PC per la schermata Sistema: indirizzo MAC, IP, sospensione (5.7).
- **Dati**: `~/.config/salotto/sites.json`, scritto in modo atomico. Campi: `id`, `name`, `url`, `iconPath`, `order`, più per i siti a dominio dinamico (5.6): `dynamic` (bool), `lastGoodUrl`, `history[]` (storico, vedi 5.6), `fallbackUrls[]`, `referencePages[]`, `domainPattern`, `signature`, `lastResolvedAt`.
- **Altri file in `~/.config/salotto/`**: `settings.json` (sensibilità del trackpad, sfondo, accento), `devices.json` e `local.token` (dispositivi abbinati, 5.5), `background.jpg` (foto di sfondo, 6.5), `tlds.txt` (elenco IANA in cache, 5.6).
- **Aggiornamento live**: quando cambio i siti dal telefono, la home sulla TV si aggiorna subito via WebSocket.

## 5. Comportamento

### 5.1 Chrome

- Si avvia con un profilo dedicato: `--user-data-dir=~/.config/salotto/chrome-profile`.
- Gli adblocker li installo io a mano dallo store, una volta sola. Il programma **non** li gestisce e **non** usa modalità headless o flag che disattivano le estensioni.
- Porta di debug solo locale: `--remote-debugging-port=0` (porta libera scelta dal sistema) con `--remote-debugging-address=127.0.0.1`. Con una porta fissa Chrome non scrive `DevToolsActivePort`; con la porta 0 sì, nel profilo dedicato: riga 1 la porta, riga 2 `/devtools/browser/<id>`. Salotto legge quel file e verifica che `/json/version` su quella porta dichiari lo stesso id.
- Sempre `--password-store=basic`: cookie e password del profilo dedicato sono cifrati con una chiave fissa e non dipendono dal portachiavi GNOME. Senza, Chrome usa chiavi diverse a seconda che il portachiavi sia disponibile o no (sessione con login automatico, avvio da systemd, portachiavi bloccato) e i login già salvati diventano illeggibili, quindi "non restano". Compromesso: la cifratura non protegge da altri processi dello stesso utente. Accettabile su un mini PC da salotto.
- Si avvia a schermo intero sulla home `/tv`.
- Se Chrome è già aperto, il programma lo riusa; se è chiuso, lo rilancia.

### 5.2 Navigazione

- Clic su un'icona della home: apre il sito **nella stessa scheda** (via DevTools `Page.navigate`).
- Pulsante **Home** del telefono: riporta la scheda su `/tv`.
- Pulsante **Indietro**: `Alt+Freccia sinistra`.
- **Overlay Home/Indietro nelle pagine dei siti**: una pillola scura in alto al centro con "Indietro" e "Home". Compare quando il cursore tocca il bordo superiore dello schermo e sparisce dopo 3 s (resta finché ci sono sopra). Funziona anche con un video a schermo intero.
  - Iniettato da DevTools in ogni scheda e iframe (`Page.addScriptToEvaluateOnNewDocument`), registrato di nuovo a ogni riconnessione a Chrome. Non compare sulla home `/tv`. Gli iframe contano solo se riempiono lo schermo.
  - Non rompe i siti: Shadow DOM chiuso, livello superiore del browser (`popover`, sopra anche al fullscreen), z-index massimo, nessuna dipendenza, solo API DOM (vale con CSP severe e Trusted Types). Il clic sulla pillola non arriva al sito.
  - I pulsanti non fanno richieste HTTP dalla pagina: chiamano un binding DevTools (`Runtime.addBinding`) e il server esegue lo stesso codice di `POST /api/nav/home` e `/api/nav/back`. Così le API non devono accettare richieste da siti esterni.
  - Limite: sulle pagine di errore di Chrome (sito irraggiungibile) lo script può non girare; restano il pulsante Home del telefono e la scorciatoia.
- **Scorciatoia GNOME per la home** (Ctrl+Alt+H): `scripts/home-shortcut.sh apply|restore|status`, reversibile.
- Ricordare l'ultimo sito aperto non serve in v1.

### 5.3 Mouse, scroll, tastiera

Scelta consigliata, da confermare dopo il punto 3:

- **Cursore e scroll**: input a livello di sistema, così il cursore è un vero cursore visibile su qualunque pagina, anche in video a schermo intero. Wayland (GNOME): `ydotool` (richiede `ydotoold` e permessi su `/dev/uinput`, da configurare in fase 2).
- **Testo scritto dal telefono**: via DevTools `Input.insertText` sulla scheda attiva. Gestisce accenti e caratteri Unicode, cosa che `xdotool type` e `ydotool type` fanno male.
- **Tasti speciali** (Invio, Backspace, Tab, frecce): `Input.dispatchKeyEvent`.
- **Volume**: `wpctl set-volume` (PipeWire) o `pactl` (PulseAudio), a passi del 5%.
- Dimensione del cursore grande (48 px) con `gsettings set org.gnome.desktop.interface cursor-size 48`, per vederlo dal divano.

### 5.4 Trackpad dal telefono

**Tasti rapidi.** Nella schermata Trackpad, sotto il selettore, una riga scorrevole in orizzontale con i siti nello stesso ordine della home: tonda da 56 px con sigla o icona e nome sotto. Un tocco manda `open` con l'id (stessa logica della home, domini dinamici compresi); il sito aperto è evidenziato con un anello bianco (lo stato del server porta `currentSiteId`). In *Impostazioni → Tasti rapidi* si nasconde la riga o si scelgono i siti (predefinito: tutti; `settings.json` → `quickKeys {enabled, ids|null}`, `null` = tutti, anche quelli aggiunti dopo).

**Zoom.** Ogni sito ha il campo *Zoom* (100/125/150/175/200 %, `zoom` in `sites.json`, assente = 100). Metodo: `Emulation.setDeviceMetricsOverride` con finestra logica `W/f × H/f` e `deviceScaleFactor = dpr·f` (f = zoom/100), misurando la finestra reale a ogni applicazione. Il layout reagisce come con Ctrl+più (media query, `vw`), senza toccare il profilo di Chrome né i tasti; verificato su Chromium reale. Si applica dopo ogni apertura dalla home (un sito a 100 % toglie lo zoom del precedente) ed è tolto quando si torna alla home. I tasti **−/+** accanto al selettore (visibili solo con un sito aperto) cambiano il livello (messaggio `zoom` con `dir` ±1) e lo salvano per quel sito. Limite: se la finestra cambia dimensione con lo zoom attivo, il nuovo livello si ricalcola al prossimo tocco di −/+ o alla prossima apertura.

**Modalità Frecce.** Comandi `nav` con `action: "dir"` (`dir`: up/down/left/right) e `action: "ok"`. Uno script iniettato con `Page.addScriptToEvaluateOnNewDocument` (stesso meccanismo del pulsante Home, solo frame principale, nome della funzione casuale a ogni avvio) sceglie l'elemento cliccabile più vicino nella direzione richiesta (a, button, [role=button], [tabindex], cursor:pointer; scartati nascosti e minuscoli), lo evidenzia con un bordo bianco da 4 px e una leggera scala e lo porta in vista. Il focus parte dal centro visibile. OK restituisce le coordinate e il server fa il clic con `Input.dispatchMouseEvent`. Senza candidati le frecce scorrono la pagina. Il bordo sparisce al primo movimento del mouse. Per sito c'è l'interruttore **Usa navigazione del sito**: le frecce e OK diventano tasti reali (`Input.dispatchKeyEvent`) e lo script non interviene.


- Un dito che scorre: sposta il cursore, con leggera accelerazione.
- Tocco singolo: clic sinistro.
- Due dita che scorrono: scroll.
- Tocco con due dita: clic destro.
- Doppio tocco: doppio clic.
- Doppio tocco e tieni premuto, poi trascina: trascinamento (barre di scorrimento, slider).
- Eventi inviati a blocchi a circa 60 Hz. Obiettivo: ritardo percepito sotto i 50 ms in LAN.
- Sensibilità regolabile (impostazione semplice, valore salvato).

### 5.5 Sicurezza e abbinamento dei dispositivi

- **Un token per dispositivo.** Ogni dispositivo abbinato ha un proprio token (32 byte casuali). Il server salva solo l'impronta SHA-256 in `~/.config/salotto/devices.json` (0600, cartella 0700) con id, nome, tipo (`phone` o `pc`), data di abbinamento e **ultimo accesso** (aggiornato al massimo una volta al minuto). Il token in chiaro esiste solo sul dispositivo.
- **Abbinamento col QR.** La TV (o *Impostazioni → Dispositivi → Abbina un altro telefono*) crea una sessione di abbinamento: un codice di 16 caratteri **valido 5 minuti e una volta sola**, messo nel QR dopo il `#` (`http://<ip>:<porta>/#p=CODICE`, quindi mai nei log). Il telefono lo scambia con `POST /api/pair` e riceve il suo token, che salva. Dopo troppi tentativi sbagliati l'indirizzo viene bloccato per un minuto (e l'abbinamento si blocca per tutti dopo 40 errori al minuto).
- **Ogni rotta `/api` e ogni messaggio WebSocket richiede il token**, anche da loopback; le uniche eccezioni sono `POST /api/pair` (ha il codice del QR) e `POST /api/pair/local`. Il confronto è a tempo costante. Host e Origin si controllano su ogni richiesta e sul WebSocket.
- **"Questo PC".** TV e impostazioni sul PC (`http://127.0.0.1:<porta>/app`) ottengono da sole il token di "Questo PC" (`local.token`, 0600) con `POST /api/pair/local`, **solo se**: la connessione arriva da loopback (127.0.0.1 o ::1), l'Host è esattamente `127.0.0.1:<porta>` o `localhost:<porta>`, l'Origin manca o è l'origine del server, e se il browser manda `Sec-Fetch-Site` è `same-origin` o `none`. Altrimenti (pagina web esterna, DNS rebinding, IP di rete locale) serve il QR. Gli script locali (`npm run home`, scorciatoia, `send`) leggono lo stesso `local.token`.
- **Quando compare il QR.** Da solo, sulla TV, **solo se nessun telefono è abbinato** (primo avvio, o dopo aver rimosso l'ultimo). Se l'utente lo chiude, non riappare finché l'elenco dei telefoni non cambia (lo stato è salvato nel server, quindi vale anche dopo un riavvio o un ritorno alla home). Con almeno un telefono abbinato non compare mai da solo, nemmeno se il telefono è spento: la TV mostra solo l'indicatore "Telefono non collegato". Il tasto QR della barra lo apre sempre a richiesta.
- **Ricollegamento.** Il telefono riusa il token salvato e si ricollega da solo (tentativi con pausa crescente fino a 8 s). Solo un rifiuto esplicito del server (dispositivo rimosso) cancella il token e mostra la schermata di abbinamento.
- **Dispositivi** (*Impostazioni → Dispositivi*): elenco con nome, ultimo accesso e stato; *Rimuovi* revoca il token e chiude i collegamenti aperti; "Questo PC" non si rimuove.
- **Aggiornamento da versioni precedenti.** Il vecchio codice unico (`auth.json`) diventa un telefono abbinato "Telefono" se un telefono si era già collegato, poi il file viene cancellato.

Verifica completa del codice, punto per punto, con rischi residui: [SICUREZZA.md](SICUREZZA.md).

### 5.6 Siti a dominio dinamico (fin dalla v1, ricerca automatica inclusa)

Alcuni siti cambiano dominio spesso. Per questi, la tessera non apre un indirizzo fisso: al clic il server **risolve l'indirizzo giusto in quel momento**, poi apre quello.

**Impostazione per sito** (toggle "Dominio dinamico" in Nuovo sito e Modifica sito):

- `domainPattern`: espressione che dice com'è fatto il dominio, es. `nomesito\.[a-z]{2,}` (precompilata dal nome).
- `signature`: una o più parole che devono comparire nel titolo o nel testo della pagina vera (es. il nome del sito). Serve a riconoscere il sito giusto.
- `fallbackUrls[]`: indirizzi alternativi che aggiungo io a mano.
- `referencePages[]`: pagine esterne che tengono aggiornato l'elenco dei domini (opzionali).

**Algoritmo di risoluzione**, in ordine, ogni passo con timeout breve. Regola di fiducia: un indirizzo scritto dall'utente (o che ha già funzionato) si apre se il sito risponde, **senza** controllo di schema e firma: con "Dominio dinamico" acceso si apre ciò che si aprirebbe con l'opzione spenta. Schema e firma servono solo per gli indirizzi trovati dalla ricerca (passi 4 e 5). Senza firma la ricerca per estensioni e sul web non parte (non si apre un sito qualunque).

1. `lastGoodUrl`, poi l'indirizzo inserito nel sito se è diverso. Se risponde (qualsiasi risposta HTTP sotto 500: un 403 da robot non conta come errore) si apre. Questo primo controllo ha 8 s suoi; il tetto di 10 s vale per i passi successivi.
2. **Storico** (`history[]`): gli altri indirizzi che in passato hanno funzionato, provati per primi quelli con più successi (a parità, il più recente). Provati a gruppi in parallelo, rispettando l'ordine.
3. `fallbackUrls[]` (scritti dall'utente: stessa fiducia del punto 1), provati in parallelo.
4. `referencePages[]`: scarica la pagina, estrai i link che combaciano con `domainPattern`, provali in parallelo.
5. **Scoperta automatica**, in due moduli separati e sostituibili:
   - **Sondaggio dei domini**: prende il nome base e lo prova con **tutte le estensioni dell'elenco IANA**, non con una lista corta. Ogni candidato è `nome.estensione` (minuscolo) e deve combaciare con `domainPattern`. Tre fasi, ognuna restringe l'elenco della precedente:
     1. **DNS** su tutti i candidati, in parallelo con concorrenza limitata (default 50 ricerche insieme, configurabile), timeout breve per ricerca. Si scartano i domini che non risolvono e quelli che risolvono a indirizzi privati, di loopback o link-local (il mini PC non deve mai essere indotto a collegarsi a macchine della LAN).
     2. **Connessione TCP sulla porta 443** ai soli domini che hanno risolto, con timeout breve (default 1,5 s), in parallelo con concorrenza limitata. Si tiene solo chi accetta la connessione. Nessuna richiesta HTTP in questa fase.
     3. **Pagina e firma** solo sui domini che hanno risposto al TCP, massimo 20 richieste HTTP in parallelo: si scarica la pagina e si verifica la firma. Redirect seguiti al massimo 3 volte; il dominio finale deve ancora combaciare con `domainPattern`.
     Le fasi possono sovrapporsi (un dominio passa alla successiva appena ha superato la precedente), ma un dominio non salta mai una fase.
   - **Ricerca web**: interroga un motore di ricerca (provider configurabile, di default una pagina HTML pubblica) con il nome del sito, estrae i domini che combaciano con `domainPattern`, li prova. Questo modulo è fragile per natura: deve fallire in silenzio e non bloccare mai gli altri.

   **Esito per passaggio.** Il risolutore restituisce, per ogni passo (ultimo indirizzo, indirizzo inserito, storico, riserva, pagine di riferimento, estensioni, ricerca web), `ok`, `ko` o `skip` (elenco vuoto o firma mancante: non è un errore) con il motivo. Quando la ricerca fallisce, TV e telefono mostrano: "Non trovo l'indirizzo di X. Provato: Ultimo indirizzo valido ko, Pagine di riferimento ko, …"; "Cerca ora" mostra lo stesso riepilogo. Lo schema predefinito accetta anche estensioni a due livelli (`co.uk`, `com.br`).

   **Elenco IANA delle estensioni**: `https://data.iana.org/TLD/tlds-alpha-by-domain.txt` (una estensione per riga, prima riga di commento con la versione, voci in maiuscolo, comprese quelle `XN--`).
   - Scaricato dal mini PC e salvato in `~/.config/salotto/tlds.txt` (scrittura atomica). Mai scaricato a ogni clic: al primo avvio se manca, poi aggiornamento periodico (default ogni 30 giorni, controllando prima se la versione è cambiata).
   - Prima di sostituire la cache si valida il file (formato delle righe, numero minimo di voci). Se il download fallisce si tiene la copia in cache; se non c'è nemmeno quella si usa una lista corta di riserva, inclusa nel programma (`.com`, `.net`, `.org`, `.io`, `.to`, `.cc`, `.me`, `.one`, `.club`, `.top`, `.xyz`, `.it`, `.so`, `.tv`, e simili).
   - Ordine di prova nella scoperta: prima le estensioni degli indirizzi nello storico (più successi prima), poi le più comuni (file di configurazione con le priorità), poi tutte le altre. Così, se il tempo finisce, si perdono solo quelle più rare.
   - Estensioni che risolvono qualunque nome (wildcard DNS) o accettano qualunque connessione non sono un problema: conta la firma sulla pagina.
   - Budget di tempo: DNS e TCP hanno un tetto complessivo (default 4 s), il resto spetta alla pagina e alla firma. Il timeout totale di 10 s non cambia.
6. Nessun candidato valido: mostra errore chiaro (vedi 7) e lascia aprire a mano un indirizzo.

**Regole di sicurezza**, non negoziabili:

- Un candidato è accettato **solo se** la firma combacia. Niente apertura di domini a caso (rischio cloni e pagine truffa).
- Dopo una risoluzione riuscita: aggiorna `lastGoodUrl` e `lastResolvedAt`, e salva il nuovo dominio.
- **Storico degli indirizzi** (`history[]`): per ogni sito dinamico si tiene l'elenco degli indirizzi che hanno funzionato, con `url`, `successes` (quante volte ha superato la verifica, firma compresa) e `lastSuccessAt` (data e ora dell'ultimo successo). Ogni risoluzione riuscita aumenta di uno `successes` dell'indirizzo usato e aggiorna la data; se l'indirizzo è nuovo, entra nell'elenco con 1. Un indirizzo che fallisce non viene cancellato, ma non conta come successo. L'elenco ha un tetto (default 20 voci): si scartano per prime quelle con meno successi e più vecchie. Si salva in `sites.json`, con scrittura atomica.
- **Adattivo**: il sito ricorda sempre l'ultimo indirizzo valido (`lastGoodUrl`) e lo prova per primo. Lo storico decide l'ordine di tutti gli altri tentativi, quindi più un indirizzo ha funzionato, prima viene provato. Lo storico si vede e si può svuotare dalla sezione "Indirizzi" del sito.
- Se il dominio è cambiato rispetto all'ultimo, notifica sulla TV per qualche secondo: "Indirizzo aggiornato: …".
- Tutte le richieste di risoluzione partono dal mini PC, con timeout totale di 10 s (dal clic), massimo 20 richieste HTTP in parallelo (le ricerche DNS e le connessioni TCP hanno un limite a parte, vedi passo 5), `User-Agent` normale.
- Risultati in cache per 10 minuti, per non rifare la ricerca a ogni clic.
- Se più candidati superano la firma, si apre il primo in ordine di priorità (5.6 punto 5); i candidati trovati dalla scoperta automatica hanno sempre la notifica "Indirizzo aggiornato: …" sulla TV.

**Durante la ricerca**: la tessera mostra un piccolo indicatore e la scritta "Cerco l'indirizzo giusto…". Il telefono può sempre annullare con Indietro.

**Gestione**: nella schermata del sito, sezione "Indirizzi" con l'indirizzo attuale, la lista di riserva modificabile, lo storico (indirizzo, successi, data dell'ultimo, con "Svuota storico"), il pulsante "Cerca ora" e l'ora dell'ultimo aggiornamento.

### 5.7 Avvio, istanza unica, sospensione e rete

**Icona e avvio**

- File `salotto.desktop` in `~/.local/share/applications` (compare nel menu di GNOME) e, se vuoi, una copia sul desktop (`xdg-user-dir DESKTOP`). Nota: GNOME 48 di base non mostra icone sul desktop, serve un'estensione (per esempio Desktop Icons NG); il menu funziona sempre.
- L'icona lancia `salotto-launch`: avvia il server (servizio `systemd --user`, vedi 8) e Chrome sulla home `/tv`.
- Gestito da `install.sh`, ripetibile.

**Istanza unica**

- Lock file in `$XDG_RUNTIME_DIR/salotto.lock` con il pid. Se il pid è vivo, un secondo avvio non apre un secondo server né un secondo Chrome: chiama `POST /api/focus` (solo da loopback) sull'istanza esistente, che porta Chrome in primo piano (`Page.bringToFront`) e lo riporta sulla home. Se il pid non esiste più, il lock è vecchio e si ignora.
- Chrome dedicato: se il suo `DevToolsActivePort` punta a un Chrome che risponde con lo stesso id, Salotto si riaggancia a quello (anche se è partito prima di lui); un file vecchio (porta muta o id diverso) si ignora e Chrome si rilancia.

**Sospendi (dal telefono)**

- Comando `suspend` su `/ws` e pulsante "Sospendi" nella schermata Sistema (6.3), con conferma ("Sospendere il mini PC?"). Il server esegue `systemctl suspend` come utente della sessione (senza `sudo`).
- Dopo la sospensione il telefono perde il collegamento ed entra in "Riconnessione…": è normale. Per riaccendere si usa Wake-on-LAN (sotto).

**Sblocco automatico al risveglio** (reversibile)

- `gsettings set org.gnome.desktop.screensaver lock-enabled false`: niente blocco schermo al risveglio.
- Login automatico GDM: in `/etc/gdm3/daemon.conf`, sezione `[daemon]`, `AutomaticLoginEnable=true` e `AutomaticLogin=<utente>` (richiede `sudo`).
- Uno script `scripts/power-setup.sh apply|restore|status` salva i valori attuali e li ripristina. I comandi esatti vengono mostrati e approvati prima di eseguirli.
- Compromesso: chi ha accesso fisico alla macchina ha la sessione. Su un mini PC da salotto è accettabile.
- Portachiavi: con il login automatico non viene sbloccato. Deciso: Chrome parte sempre con `--password-store=basic` (5.1), quindi i login non dipendono dal portachiavi.

**Wake-on-LAN**

- Prerequisito nel BIOS/UEFI: attivare "Wake on LAN" / "Power on by PCIe". Non si può fare dal sistema.
- Verifica scheda di rete (interfaccia `enp1s0` su questo PC): `sudo ethtool enp1s0 | grep Wake-on` deve mostrare `g` in `Supports Wake-on`.
- Abilitazione persistente, una delle due, mostrata e approvata prima:
  - **NetworkManager** (consigliata): `nmcli -t -f NAME,DEVICE connection show --active` per trovare il nome della connessione, poi `nmcli connection modify "<nome>" 802-3-ethernet.wake-on-lan magic` e `nmcli connection up "<nome>"`.
  - **systemd (file `.link`)**: `/etc/systemd/network/50-wol.link` con `[Match]` sul `MACAddress` e `[Link]` con `WakeOnLan=magic`, poi riavvio.
- Funziona dalla sospensione. Da spento (S5) dipende dal BIOS. Solo su cavo Ethernet.
- Reversibile: `nmcli connection modify "<nome>" 802-3-ethernet.wake-on-lan default` (o rimozione del file `.link`).

**Wake-on-LAN dall'iPhone**

- Una PWA **non può** inviare il pacchetto magico: il browser non ha accesso a socket UDP né al broadcast di rete.
- Alternative:
  - un'app Wake-on-LAN dall'App Store (inserisci MAC, indirizzo di broadcast e porta UDP 9);
  - la funzione Wake-on-LAN del router, se ce l'ha (di solito nella sua pagina web o app).
- Il server può aiutare: la schermata Sistema mostra **indirizzo MAC, IP e indirizzo di broadcast** (letti da `/sys/class/net/<interfaccia>/address` e dalla configurazione di rete, via `GET /api/system`), con pulsante "Copia". Con il PC sospeso il server non risponde, quindi la PWA salva gli ultimi valori nella memoria locale del telefono, e va aperta almeno una volta prima di sospendere.
- Valutazione: sì, conviene esporlo (costa poco, evita di cercare il MAC a mano). Resta protetto dal token (5.5).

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
- Barra in alto: a sinistra il nome (`Salotto`, 30 px, 600). A destra: indicatore del telefono (pallino verde "Telefono collegato"; "Telefono non collegato" se è abbinato ma spento; "Nessun telefono abbinato" altrimenti — 26 px, secondario, mai un popup), l'ora (34 px, 500) e **tre pulsanti tondi da 52 px nell'ordine QR, ingranaggio, alimentazione** (gap 20 px). Hover e focus: scala 1.12, bordo bianco 4 px e un'etichetta sotto il pulsante ("Collega telefono", "Impostazioni", "Spegni"). Tab/Invio li usano.
  - **QR**: popup col QR per abbinare un telefono (5.5), valido 5 minuti, sempre disponibile anche con telefoni già abbinati; si chiude con Esc, click fuori o abbinamento riuscito. Alla scadenza il QR è sostituito da "QR scaduto" e dal pulsante "Nuovo QR".
  - **Ingranaggio**: apre le impostazioni complete sul PC (`http://127.0.0.1:<porta>/app`) nella stessa scheda del Chrome di Salotto, con abbinamento automatico locale e senza QR (5.5). In alto c'è un pulsante **Home** chiaro (accento, 48 px) che riporta alla TV; Esc torna indietro di una schermata e, dalla prima, alla Home.
  - **Alimentazione**: Sospendi / Esci da Salotto / Spegni il PC, ognuno con conferma.
- Sotto: nome del sito in focus (64 px, 700, letter-spacing -0.03em) e il suo dominio (28 px, secondario).
- Griglia: 5 colonne, gap 40 px. Tessera 288×180, raggio 22 px, nome sotto (28 px, centrato).
- Ultima tessera sempre "Aggiungi": bordo tratteggiato 3 px, icona +. Il clic apre il modulo "Nuovo sito" nelle impostazioni sul PC (`/app#nuovo-sito`).
- **Focus** (cursore sopra la tessera): scala 1.08, ombra `0 28px 56px rgba(0,0,0,.65)`, anello bianco 4 px, nome in bianco e 600. Transizione 180 ms. Il titolo in alto segue la tessera in focus. Rispettare `prefers-reduced-motion`.
- In basso, hint fisso: "Muovi il dito sul telefono · Tocca per aprire" (26 px, terziario).
- Icone: favicon o apple-touch-icon del sito, ritagliate nella tessera. Se manca, monogramma (iniziali, 64 px, 600) su un colore scuro opaco. **Niente loghi disegnati a mano.**
- Oltre 10 siti: la griglia scorre in verticale, la riga in focus resta visibile.

### 6.3 Telefono (PWA, 390×844 di riferimento)

PWA a schermo intero (`display: standalone`), tema scuro, aree sicure rispettate, nessun zoom accidentale. Mantenere lo schermo acceso mentre l'app è aperta (Wake Lock). Bersagli touch almeno 44 px.

**Schermata Trackpad** (principale)

- Intestazione: pallino verde con "Salotto · connesso" a sinistra, pulsante tondo 44 px con icona griglia a destra (apre Impostazioni).
- Selettore **Trackpad | Frecce** sotto l'intestazione (scelta ricordata sul telefono). In modalità **Frecce**: croce direzionale grande con OK al centro; tenendo premuta una freccia il comando si ripete (dopo 350 ms, poi ogni 110 ms). Indietro e Home restano nella barra in basso.
- Trackpad: occupa tutto lo spazio libero, superficie `#1C1C1E`, raggio 28 px, bordo 1 px. In basso tre righe di aiuto (14 px): "Un dito: muovi il cursore", "Tocca: clic", "Due dita: scorri la pagina".
- Barra in basso, 5 pulsanti tondi da 52 px con etichetta da 11 px: Indietro, Home, **Tastiera** (colore accento), Vol −, Vol +.

- Sotto il selettore: **riga dei tasti rapidi** (5.4) e, accanto al selettore, il gruppo zoom − 125 % + quando un sito è aperto.

**Schermata Impostazioni**

- Titolo "Impostazioni" (32 px, 700), "Fine" a destra. Lista in una superficie arrotondata, righe da almeno 56 px: **I miei siti** (Gestione siti), **Sfondo** (6.5), **Trackpad**, **Tasti rapidi**, **Dispositivi** (5.5), **Sistema**.
- **Sul PC** (`/app`): la stessa app, con contenuto centrato di larghezza massima 560 px e barra Home in alto. Mouse e tastiera: Tab/Maiusc+Tab scorrono i controlli (focus con contorno bianco 3 px), Invio conferma un modulo, Esc chiude il foglio aperto o torna indietro. I siti si riordinano trascinando la maniglia col mouse o con le frecce su/giù quando la maniglia ha il focus.
- **Sistema**: pulsante "Sospendi" (con conferma), indirizzo MAC, IP e broadcast con "Copia" e nota su Wake-on-LAN, elenco dei dispositivi abbinati (5.5).

**Schermata Tastiera**

- Si apre dal pulsante Tastiera. Intestazione con "Fine" a destra.
- Campo di testo grande (56 px) e pulsante "Invia" (80 px, accento). Ogni carattere digitato arriva subito nel campo attivo sulla TV (modalità live), "Invia" manda Invio.
- Sotto, trackpad ridotto sempre attivo, così posso cliccare nel campo giusto.
- Tastiera di iOS in basso.

**Schermata Gestione siti** (da Impostazioni, riga "I miei siti")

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

### 6.5 Sfondo

Schermata "Sfondo" nell'app del telefono (da Impostazioni). Lo sfondo vale per la home `/tv`; le pagine dei siti restano di Chrome.

- **Tinte unite scure**: una fila di campioni tondi (44 px), tra cui il predefinito `#0B0B0D`. Proposta di valori, tutti molto scuri: `#0B0B0D`, `#111318`, `#0E1A2B`, `#1A1230`, `#14231C`, `#241416`.
- **Foto dall'iPhone**: pulsante "Scegli foto" (selettore file di iOS). Il telefono la ridimensiona prima dell'invio (lato lungo massimo 3840 px) e la ricodifica in JPEG: così gestisce anche HEIC, toglie i dati EXIF (posizione) e il server non ha bisogno di librerie per le immagini. Il server accetta solo JPEG (controllo dei primi byte) fino a 10 MB.
- **Sfocatura** (0–40 px) e **oscuramento** (0–80%): due cursori. Si applicano sulla TV via CSS, senza modificare il file: reversibili e immediati.
- **Contrasto**: il testo deve restare leggibile, almeno 4.5:1. Il telefono misura la luminanza dello sfondo dopo sfocatura e oscuramento (95° percentile) e la confronta col testo più debole della home (terziario `#8E8E93`). Se il valore non basta, il cursore dell'oscuramento si blocca al minimo necessario e compare "Oscuramento minimo per leggere i testi". Il server rifiuta valori sotto quel minimo.
- **Anteprima in tempo reale**: mentre muovo i cursori o scelgo una foto, la TV mostra subito il risultato (messaggi `/ws`, a frequenza limitata). "Salva" rende definitivo; "Annulla" e "Indietro" ripristinano lo sfondo salvato.
- **Salvataggio**: `~/.config/salotto/background.jpg` e impostazioni in `~/.config/salotto/settings.json` (tipo, colore, sfocatura, oscuramento, minimo di oscuramento). Scrittura atomica. Per la TV restano valide le regole di 6.2 (margini, testi).

## 7. Stati ed errori

- Telefono disconnesso: striscia in alto "Riconnessione…", riprova da solo con backoff.
- TV senza telefono collegato: pallino grigio, "Nessun telefono collegato".
- Sito non raggiungibile: Chrome mostra il suo errore; Home e Indietro devono funzionare comunque.
- Dominio dinamico non risolto: sulla TV "Non trovo l'indirizzo giusto", sul telefono i pulsanti "Riprova" e "Modifica indirizzi". Niente apertura di indirizzi non verificati.
- Se Chrome si chiude, il server lo riapre sulla home.
- Dopo "Sospendi" il telefono mostra "Riconnessione…" finché il PC non si risveglia (Wake-on-LAN).
- Foto di sfondo non valida o troppo grande: messaggio chiaro sul telefono, lo sfondo precedente resta.

## 8. Avvio automatico

- Servizio `systemd --user` per il server, con restart automatico.
- Chrome parte all'avvio della sessione GNOME sulla home `/tv` a schermo intero, tramite file `.desktop` in `~/.config/autostart`.
- Il file `.desktop` di avvio dal menu e l'istanza unica sono in 5.7.
- Script `install.sh` ripetibile (installa anche `salotto-launch`, i file `.desktop` e il servizio) e un `README` breve con: come rigenerare il token, dove sta `sites.json`, come aggiornare.

## 9. Fasi di lavoro

Ogni fase si chiude con una verifica che posso fare io.

1. **Server e home** (fatta): server, `/tv` con siti di prova da `sites.json`, avvio di Chrome col profilo dedicato.
2. **Input** (fatta): cursore, clic, scroll, testo, tasti, volume. Prova con un sito vero.
3. **App telefono**: trackpad, tastiera, collegamento con token e QR.
4. **Gestione siti e domini dinamici**: aggiungi, rimuovi, riordina, icone automatiche, aggiornamento live sulla TV, risoluzione dinamica completa (5.6) con elenco IANA e ricerca automatica.
5. **Sfondo** (6.5): schermata Sfondo, tinte e foto, sfocatura e oscuramento, anteprima live sulla TV, controllo del contrasto.
6. **Icona, istanza unica, Sospendi, Wake-on-LAN e rifinitura** (5.7): file `.desktop`, `salotto-launch`, lock file, comando e pulsante Sospendi, sblocco automatico, Wake-on-LAN con schermata Sistema, avvio automatico, errori, riconnessione, README.

## 10. Criteri di accettazione

- Dal divano apro Disney+, cerco un titolo scrivendo col telefono e avvio il video senza toccare il PC.
- I miei 3 adblocker sono attivi nel Chrome lanciato dal programma.
- Ritardo del cursore non fastidioso in LAN.
- Aggiungo un sito dal telefono e compare subito sulla TV, con icona.
- Dopo un riavvio del mini PC, tutto riparte da solo sulla home.
- Nessuna porta raggiungibile da fuori la LAN, nessun accesso senza token.
- Un sito a dominio dinamico, con il suo vecchio indirizzo non più valido, si apre comunque sul dominio giusto in meno di 10 s, e non apre mai un dominio la cui firma non combacia.
- Lo sfondo scelto dal telefono compare subito in anteprima sulla TV, resta dopo il riavvio e il testo mantiene almeno 4.5:1 di contrasto.
- Dall'icona nel menu parte tutto; un secondo clic non crea un secondo server né un secondo Chrome.
- "Sospendi" dal telefono mette a riposo il PC; con Wake-on-LAN (app o router) si risveglia, senza schermata di blocco, e il telefono si ricollega da solo.

## 11. Decisioni

Prese: Chrome dedicato sempre con `--password-store=basic` (5.1), nome **Salotto**, accento **#0071E3**, porta server **3000**, Wayland + `ydotool`, GNOME, siti iniziali = quelli del mockup, Inter in locale (`@fontsource/inter`). Fino alla fase 3 (token) il server risponde solo su `127.0.0.1`.

Ancora aperte (da chiedermi, non da assumere):


- Per i siti dinamici: firma e pagine di riferimento (le fornisco io per ogni sito). Le estensioni non servono più: si usa l'elenco IANA completo.
- App Wake-on-LAN per iPhone o funzione del router: da scegliere.
- Icone sul desktop: serve un'estensione di GNOME, da decidere se installarla.
