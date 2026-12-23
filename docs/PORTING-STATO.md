# Porting su macOS e Windows: stato

Documento di lavoro del branch `porting`. Si aggiorna alla fine di ogni fase.
Legenda: **provato** = eseguito su una macchina vera di quel sistema; **CI** = provato solo dalle prove automatiche
su GitHub Actions; **scritto, non provato** = codice o script presente, mai eseguito su quel sistema.

## Piano

| Fase | Contenuto |
|---|---|
| A | CI su GitHub Actions (Linux, macOS, Windows, Node 22): `npm ci`, `tsc --noEmit`, `npm test`, installatore in `--dry-run` |
| B | Problemi comuni: riconoscimento di Chrome senza `/proc`, indirizzo del QR senza interfacce virtuali, aggiornamento dall'app con riavvio per sistema e percorso di Node stabile |
| C | Installatori (`install.sh` per Linux e macOS, `install.ps1` per Windows) con `--dry-run` e `--uninstall`, regola firewall per la sola rete locale, `npm run doctor` |
| D | Avvio automatico con riavvio se si blocca; "Esci" resta chiuso. Linux: accesso automatico a GNOME (documentato), avvio dal telefono con il socket di systemd (indirizzi fissati all'installazione) |
| E | macOS: LaunchAgent, Chrome, mouse, volume, sospensione, icona, percorso di Node |
| F | Windows: processo PowerShell unico per volume e mouse, Utilità di pianificazione, firewall, sospensione |

## Fatto

- Branch `porting` creato da `origin/v1-2`.
- Fase A: `.github/workflows/ci.yml` (vedi sotto).
- Prova dei segreti: ammesso il dominio riservato `.test` (RFC 2606), usato da `test/iphone-real.test.ts`; prima la prova falliva già su `v1-2`.
- Fase B, dietro `src/platform/` (Linux: stesso codice di prima, solo spostato):
  - **Processi**: riga di comando e stato con `/proc` (Linux), `ps` (macOS), `Get-CimInstance` (Windows). Su Windows il profilo non ha un `SingletonLock` con il pid: si cercano i processi principali di Chrome con esattamente il nostro `--user-data-dir`; se Chrome è aperto ma non si lascia verificare, Salotto non ne apre un secondo e la TV mostra «Chiudi Chrome di Salotto e riavvia» (il controllo riprova con pause crescenti, senza aprire finestre). Un Chrome trovato così non viene mai chiuso da Salotto.
  - **Indirizzo del QR**: prima l'interfaccia con la rotta predefinita (`/proc/net/route`, `route -n get default`, `Get-NetRoute`), mai una virtuale. Elenchi per sistema: Linux invariato; macOS `utun`, `awdl`, `llw`, `bridge`, `ap`, `anpi`, `gif`, `stf`, `ipsec`, `ppp`, VM; Windows `vEthernet`/WSL/Hyper-V, VMware, VirtualBox, Docker, Tailscale, ZeroTier, WireGuard, OpenVPN, Bluetooth, tunnel. Fuori da Linux la rotta si rilegge in sottofondo ogni 30 s (la TV la chiede a ogni stato).
  - **Aggiornamento dall'app**: percorsi di git, Node e npm per sistema; riavvio con `systemctl --user` (Linux, invariato), `launchctl kickstart -k` (macOS), uscita con codice 75 che il supervisore dell'attività riconosce (Windows). Node sotto fnm, nvm, volta o in una cartella temporanea: avviso e Node di sistema (Linux resta su `/usr/bin/node` come prima).
  - **Argomenti di Chrome** propri di Linux (`--password-store=basic`, `--ozone-platform-hint=auto`) spostati nel livello di sistema.
  - Prove: `test/porting.test.ts` (sistemi simulati), `test/update.test.ts` (launchd e supervisore Windows simulati). Le prove con permessi POSIX li saltano solo su Windows; quelle solo Linux (ponte uinput, migrazione dal Chrome delle versioni precedenti) si saltano altrove con il motivo.- Fase C:
  - **`install.sh`** (Linux e macOS) e **`install.ps1`** (Windows), dal repository già clonato: controlli, installazione di ciò che manca (apt stampato, brew eseguito, winget stampato), `npm ci`, servizio, avvio automatico, regola del firewall, avvio, `npm run doctor` finale. Opzioni: `--dry-run` / `-DryRun`, `--uninstall` / `-Uninstall`, `--no-autostart`, `--no-start`. Idempotenti.
  - Linux: icone `.desktop` e avvio automatico **identici** a prima (verificato: stessi file, byte per byte, con HOME finta). L'unità `systemd --user` era identica fino al socket di systemd; ora cambia solo `ExecStart` (Node diretto invece di `npm start`, vedi sotto), e si aggiunge `salotto.socket`. In più: `ydotool.service` abilitato se c'è ma è fermo, collegamento `~/.local/bin/salotto`, npm del servizio preso da `/usr/bin/npm` se quello attuale è di fnm/nvm, avvio a fine installazione.
  - Privilegi: mai eseguiti. Si stampano alla fine in un solo blocco (sudo su Linux e macOS, PowerShell da amministratore su Windows).
  - Firewall: una sola regola per la porta 3000, solo dalla rete locale **rilevata sul posto** (rotta predefinita → rete dell'interfaccia; solo reti private). ufw o firewalld su Linux; profilo Privato su Windows (con l'avviso se la rete è Pubblica); su macOS il firewall è per app: se è attivo si consente Node. Mai reset né disattivazione.
  - macOS: Accessibilità non concedibile da script; l'installatore apre la schermata giusta e spiega cosa premere.
  - **`npm run doctor`** (e `salotto doctor`): Node (versione e percorso stabile), Chrome, cartella dati, porta, rete locale, servizio, input, permessi, audio, firewall, ibernazione (Windows). Per ogni cosa mancante stampa la riga esatta. Solo letture.
  - `install-macos.sh` resta come nome vecchio e rimanda a `install.sh`. Il suo LaunchAgent aveva `KeepAlive=true` (Salotto ripartiva anche dopo «Esci»): ora `SuccessfulExit=false`.
  - `install.ps1` sostituisce quello di prima (collegamento in Esecuzione automatica) con l'attività pianificata e il supervisore `scripts/salotto-win.ps1`; il vecchio collegamento si toglie.
  - CI: passo dell'installatore in prova su tutti e tre i sistemi.
  - Prove: `test/doctor.test.ts` (tre sistemi simulati), `test/install.test.ts` (la prova non scrive nulla; sudo e comandi da amministratore solo stampati; firewall mai reset).- Fasi D, E, F:
  - **Avvio automatico con riavvio se si blocca, «Esci» resta chiuso**: Linux `Restart=on-failure` (invariato); macOS `KeepAlive` con `SuccessfulExit=false` + `RunAtLoad`; Windows attività pianificata all'accesso + supervisore `scripts/salotto-win.ps1` (0 = resta chiuso, 75 = aggiornamento, altro = riavvio dopo 3 s, 60 s se cade 5 volte in un minuto).
  - Accesso automatico a GNOME: blocco di comandi documentato in `docs/INSTALLAZIONE.md` (sudo, lo lancia l'utente).
  - **Avvio dal telefono con il socket di systemd (opzione 1)**: `install.sh` scrive `~/.config/systemd/user/salotto.socket` con `ListenStream=127.0.0.1:3000` e `ListenStream=<indirizzo rilevato>:3000` (mai `0.0.0.0`; senza rete locale solo `127.0.0.1`), `FreeBind=yes`, legato a `graphical-session.target`. Il server (`src/systemd-socket.ts`) prende i socket solo se `LISTEN_PID` è il suo pid, solo se sono socket, e tiene solo `127.0.0.1` e un IPv4 privato (RFC 1918) sulla sua porta: gli altri si chiudono con un messaggio. Le variabili `LISTEN_*` si tolgono subito (Chrome non le eredita; verificato che i figli non ricevono i socket).
  - Per ricevere i socket il servizio avvia Node direttamente (`node --import tsx src/main.ts`, il Node accanto all'npm stabile): con `npm start` i socket si perdono (verificato: npm → sh → tsx → node non li passa).
  - Se l'indirizzo del PC cambia, il socket resta sul vecchio: il server si lega comunque al nuovo appena parte (come prima), ma da fermo il telefono non lo avvia. Il doctor lo segnala («salotto.socket ascolta su …, ma ora il PC ha …») con `./install.sh` come rimedio; `docs/INSTALLAZIONE.md` consiglia la prenotazione DHCP sul router. Nessuno script con privilegi.
  - Il doctor non avvia Salotto: con il servizio fermo e il socket attivo non chiede nulla alla porta.
  - La pagina «Salotto non risponde» della PWA compare dopo 10 s invece di 1,5 s.
  - Prove: `test/systemd-socket.test.ts` (regole sui socket, e un avvio vero con `systemd-socket-activate`: la prima richiesta avvia il server; `0.0.0.0` e porta sbagliata rifiutati), `test/doctor.test.ts`, `test/install.test.ts`.
  - macOS: LaunchAgent con Node di Homebrew, Chrome da `/Applications`, mouse CGEvent (ponte JXA, Accessibilità), volume con `osascript`, `pmset sleepnow`, `~/Applications/Salotto.app` per il doppio clic, `scripts/salotto-launch` e `scripts/salotto-api` sanno usare launchd e la cartella dati di macOS. **Nessuna app con un permesso suo** (scelta): il permesso Accessibilità resta a Node; doctor e documenti dicono di segnalarlo se sparisce dopo un aggiornamento di Node. La scelta si rivede dopo la prova sul MacBook.
  - Windows: **un solo PowerShell sempre attivo** (`scripts/bridge-win32.ps1` + `src/platform/line-bridge.ts`) per mouse, volume e sospensione, con richieste numerate (una risposta in ritardo non si scambia per un'altra). Prima il volume lanciava un PowerShell per pressione. «Sospendi» con `Application.SetSuspendState(Suspend)` invece di `rundll32`, che con l'ibernazione attiva ibernava. Il doctor stampa `powercfg /hibernate off` solo se serve.
  - Prove: `test/line-bridge.test.ts`.
- Documenti: `docs/INSTALLAZIONE.md` (nuovo), `docs/MULTIPIATTAFORMA.md` e README (IT/EN) con lo stato per sistema.
- **Lock di istanza unica** (logica comune, Linux compreso): la gara c'era. Un avvio lento a giudicare il lock vecchio poteva spostare via il lock **appena creato** da un altro avvio; nell'istante in cui il file mancava, un terzo ne creava uno suo: due istanze. Prova ripetibile (`test/instance.test.ts`, «gara ripetibile»): prima della correzione A e C vincono entrambi, sempre; dopo, ne vince uno. Correzione minima: il lock vecchio si toglie solo tenendo una «presa» esclusiva (`salotto.lock.presa`, creata in modo atomico come il lock) e solo se il file è ancora esattamente quello giudicato vecchio; niente più spostamenti con `rename`. Una presa abbandonata da un avvio morto si toglie dopo 10 s. La creazione del lock resta atomica (`link`, ripiego `O_EXCL`) e il controllo che il processo che lo tiene sia vivo e sia Salotto è quello di prima.
- **Chrome lento all'avvio**: dopo il lancio si aspetta `DevToolsActivePort` con controlli ogni 200 ms fino a **45 s** (prima 25 controlli, circa **5 s**); per 90 s dal nostro avvio un Chrome che non risponde ancora è «in avvio»: niente secondo Chrome, niente «chiudilo», messaggio «riprovo da solo». Se il processo lanciato esce, l'attesa finisce subito. Tempi misurati qui (contenitore, 4 core, Chrome for Testing 158 headless): a riposo il file compare in ~105 ms e risponde in ~140 ms; con 8 processi a CPU piena ~200 ms e ~270 ms. Avvio ritardato apposta (lanciatore che aspetta prima di avviare Chrome vero): prima della correzione, ritardo 7 s → errore dopo 4,8 s, ritardo 20 s → errore a ogni controllo; dopo, 7 s → ok in 7,3 s, 20 s → ok in 20,3 s, 50 s → messaggio «riprovo da solo» a 45 s e ok al controllo successivo. Prova nuova con Chrome vero che parte dopo 7 s (`test/chrome-lento-real.test.ts`): fallisce sul codice di prima, passa ora. La prova con Chrome reale esistente aspetta già con controlli ripetuti (ora fino a 45 s).
- **Scansione della storia**: elenco documentato dei riscontri noti e innocui (`KNOWN` in `scripts/scanner.ts`): commit 70848fd, file `test/porting.test.ts`, 17 indirizzi inventati della prova. Si escludono solo quella combinazione esatta di commit, file e valore. `bash scripts/scansione-storia.sh` → OK. Storia non riscritta.
- **`origin/v1-2` ha una prova fallita** (controllato in una copia a parte, `v1-2` non toccato): `test/secrets.test.ts` «repository: gli indirizzi http(s) usano solo…» con 4 riscontri `test/iphone-real.test.ts: dominio salotto.test`, perché su `v1-2` il dominio riservato `.test` non è ammesso. Corretto solo su `porting` (ca45431).

## Verificato

Solo ciò che ha girato davvero. «CI» = GitHub Actions su questo branch.

| Cosa | Dove | Esito |
|---|---|---|
| `npm test` | Linux, qui (contenitore senza schermo, 4 core) | 339 prove: 335 ok, 2 saltate, fallisce solo `dpad-real` (dipende dall'ambiente: finestra headless alta 487 px) |
| `npm test` in CI, Ubuntu | commit 51f7d7d | verde: 339 prove, 337 ok, 2 saltate (sul 3395194 era fallita «migrazione…», difetto della prova corretto in ea261e8, vedi sotto) |
| `npm test` in CI, Windows | commit 3bdc161, 3395194 e 51f7d7d | verde (51f7d7d: 318 prove, 303 ok, 15 saltate), lock di istanza unica compreso; `install.ps1 -DryRun` (PowerShell 5.1) ok |
| `npm test` in CI, macOS | commit c461722 (`macos-latest`) e 3395194 (`macos-15`); **non** sul 51f7d7d (annullato in coda, vedi Note sulla CI) | verde: 318 prove sul 3395194, 302 ok, 16 saltate con il motivo (nessun Chrome trovato dalle prove, 127.0.0.2 assente, parti solo Linux), 0 fallite; `./install.sh --dry-run` ok con la bash 3.2 di macOS |
| Avvio dal telefono (socket) | Linux, qui, con `systemd-socket-activate` e `node --import tsx src/main.ts` | la prima richiesta avvia il server e riceve 200 dopo ~0,5 s; `0.0.0.0`, un indirizzo non privato e la porta sbagliata rifiutati; i processi figli non ricevono i socket |
| `install.sh` con il socket | Linux, qui, HOME finta e comandi finti | socket con 127.0.0.1 e l'indirizzo rilevato (senza rete: solo 127.0.0.1); servizio con Node diretto; `systemd-analyze verify` senza errori sull'unità del socket |
| Lock, gara ripetibile | Linux, qui | prima della correzione due vincitori a ogni esecuzione (anche su una copia di `origin/v1-2`), dopo uno solo |
| Chrome lento | Linux, qui, Chrome vero | vedi i tempi sopra; prova nuova con avvio dopo 7 s: fallisce sul codice di prima, passa ora |
| Prova «migrazione…» | Linux, qui | difetto della prova: 2 fallimenti su 15 (codice nuovo) e 1 su 20 (codice di prima), sempre «si lancia solo dopo la chiusura del vecchio» (processo già morto ma non ancora raccolto da Node); corretta la prova: 0 su 40 |
| Scansione della storia | qui | `OK: nessun riscontro in … commit (17 noti e innocui…)` |
| `install.sh` uguale a prima su Linux | contenitore, HOME finta | file `.desktop` identici; unità systemd uguale tranne `ExecStart` |

## Da provare (sulla macchina vera)

- **Debian**: `./install.sh` (fa ripartire Salotto una volta per il socket); `systemctl --user status salotto.socket`; «Esci da Salotto», poi aprire l'app sul telefono: Salotto deve ripartire da solo con Chrome; `npm run doctor`; dopo un cambio di indirizzo (o simulandolo), il doctor deve dire di rilanciare `./install.sh`. Da verificare in particolare che il socket parta con la sessione GNOME (`graphical-session.target`) e che Chrome avviato così abbia lo schermo (Wayland).
- macOS (scritto, non provato): `./install.sh`, permesso Accessibilità a Node (e cosa succede dopo `brew upgrade node`: se il permesso sparisce, segnalalo), mouse e scorrimento, volume, «Sospendi», «Esci» che resta chiuso, riavvio dopo un crash (`kill -9` del processo), aggiornamento dall'app (`launchctl kickstart`), doppio clic su `~/Applications/Salotto.app`, `npm run doctor`, `./install.sh --uninstall`.
- Windows (scritto, non provato): `install.ps1` e il blocco da amministratore, attività pianificata all'accesso, mouse/volume con un solo PowerShell (Gestione attività: un solo `powershell.exe` figlio), «Sospendi» senza ibernare, «Esci» che resta chiuso, riavvio dopo un crash, aggiornamento dall'app (uscita 75), collegamenti nel menu Start, regola firewall dal telefono, `install.ps1 -Uninstall`.

## Domande aperte

- **Lock di istanza unica su `v1-2`**: la gara esiste anche su Linux. Su `origin/v1-2` `src/instance.ts` è identico a quello di `porting` prima della correzione, e la prova «gara ripetibile» lì fallisce (due vincitori). Sulla macchina vera è improbabile (servono tre avvii quasi insieme e un lock vecchio), ma possibile: per esempio l'avvio automatico al login insieme a un doppio clic sull'icona dopo un crash. **Da confermare** se portare la correzione (commit 3b2e408, solo `src/instance.ts` e la sua prova) su `v1-2`: non l'ho toccato.
- **Prova dei segreti su `v1-2`**: fallisce lì (dominio `.test`, vedi sopra). La correzione è in ca45431 su `porting`; anche questa va portata su `v1-2` solo se lo decidi tu.
- **macOS, permesso a Node**: la scelta (nessuna app ponte) si rivede dopo la prova sul MacBook.

## Note sulla CI

- Il repository è **pubblico**: i minuti di macOS e Windows su GitHub Actions non si pagano. Se diventasse privato, costerebbero circa 10 volte (macOS) e 2 volte (Windows) quelli di Linux: in quel caso conviene limitare la CI a `push` su `porting` e al lancio manuale.
- Sicurezza: `permissions: contents: read`, nessun segreto, niente `pull_request_target`, azioni bloccate a un commit (SHA) con il numero di versione in commento, `timeout-minutes` e `concurrency`.
- Le prove che richiedono schermo, systemd o permessi particolari si saltano con un messaggio che dice perché.
- **macOS**: con `macos-latest` il job è rimasto in coda circa 15 minuti e poi GitHub l'ha annullato senza log (più volte); una volta ha trovato una macchina dopo circa 10 minuti. Ora `macos-15`: su 2 esecuzioni, una volta la macchina è arrivata in pochi secondi (3395194, verde), l'altra (51f7d7d) è rimasta in coda circa 15 minuti ed è stata annullata come prima. Il cambio aiuta ma non risolve: la disponibilità delle macchine macOS di GitHub non dipende da noi. GitHub Actions **non ha un limite per il tempo in coda**: `timeout-minutes: 30` vale da quando il job parte; un job che non trova una macchina lo annulla GitHub stesso.
- Sul runner macOS le prove con Chrome vero si saltano: le prove cercano Chrome solo con i nomi di Linux.
