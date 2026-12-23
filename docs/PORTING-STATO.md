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
| D | Avvio automatico con riavvio se si blocca; "Esci" resta chiuso. Linux: accesso automatico a GNOME (documentato), attivazione dal telefono con il socket di systemd (da decidere) |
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
  - Linux: unità `systemd --user`, icone `.desktop` e avvio automatico **identici** a prima (verificato: stessi file, byte per byte, con HOME finta). In più: `ydotool.service` abilitato se c'è ma è fermo, collegamento `~/.local/bin/salotto`, npm del servizio preso da `/usr/bin/npm` se quello attuale è di fnm/nvm, avvio a fine installazione.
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
  - Attivazione tramite socket di systemd: **non implementata, in attesa di scelta** (vedi Domande).
  - macOS: LaunchAgent con Node di Homebrew, Chrome da `/Applications`, mouse CGEvent (ponte JXA, Accessibilità), volume con `osascript`, `pmset sleepnow`, `~/Applications/Salotto.app` per il doppio clic, `scripts/salotto-launch` e `scripts/salotto-api` sanno usare launchd e la cartella dati di macOS. App con permesso suo: **non costruita, in attesa di scelta**.
  - Windows: **un solo PowerShell sempre attivo** (`scripts/bridge-win32.ps1` + `src/platform/line-bridge.ts`) per mouse, volume e sospensione, con richieste numerate (una risposta in ritardo non si scambia per un'altra). Prima il volume lanciava un PowerShell per pressione. «Sospendi» con `Application.SetSuspendState(Suspend)` invece di `rundll32`, che con l'ibernazione attiva ibernava. Il doctor stampa `powercfg /hibernate off` solo se serve.
  - Prove: `test/line-bridge.test.ts`.
- Documenti: `docs/INSTALLAZIONE.md` (nuovo), `docs/MULTIPIATTAFORMA.md` e README (IT/EN) con lo stato per sistema.

## Verificato

| Cosa | Dove |
|---|---|
| `npm test` | Linux (contenitore senza schermo): verde tranne `dpad-real`, che dipende dall'ambiente (finestra headless alta 487 px) |
| `npm test` in CI | Ubuntu: verde (la prova con Chrome reale a volte non trova DevToolsActivePort in tempo). Windows: verde tranne il lock di istanza unica (vedi Domande). macOS: in coda su GitHub per tutta la sessione, poi annullato senza mai trovare una macchina (nessun esito completo); una prima esecuzione parziale aveva mostrato le prove SSRF con 127.0.0.2 e i percorsi solo Linux, ora saltati con il motivo |
| `install.sh` uguale a prima su Linux | Contenitore, HOME finta: unità systemd e file `.desktop` identici byte per byte alla versione precedente |
| `install.sh --dry-run` | Linux (qui e in CI): nessun file scritto |
| `install.ps1 -DryRun` | Windows PowerShell 5.1 in CI: Node trovato, rete locale rilevata, blocco da amministratore stampato, accenti corretti |
| `npm run doctor` | Linux (contenitore): segnala ciò che manca con la riga per sistemarlo |

## Da provare (sulla macchina vera)

- macOS (scritto, non provato): `./install.sh`, permesso Accessibilità a Node, mouse e scorrimento, volume, «Sospendi», «Esci» che resta chiuso, riavvio dopo un crash (`kill -9` del processo), aggiornamento dall'app (`launchctl kickstart`), doppio clic su `~/Applications/Salotto.app`, `npm run doctor`, `./install.sh --uninstall`.
- Windows (scritto, non provato): `install.ps1` e il blocco da amministratore, attività pianificata all'accesso, mouse/volume con un solo PowerShell (Gestione attività: un solo `powershell.exe` figlio), «Sospendi» senza ibernare, «Esci» che resta chiuso, riavvio dopo un crash, aggiornamento dall'app (uscita 75), collegamenti nel menu Start, regola firewall dal telefono, `install.ps1 -Uninstall`.
- `install.sh` su Debian vero (provato solo in un contenitore e con HOME finta).

## Domande aperte

- **(b) Attivazione tramite socket di systemd** (aprendo la PWA con Salotto fermo, parte da solo). Il server oggi ascolta su 127.0.0.1 e sull'IP di rete locale, mai su 0.0.0.0: un socket di systemd deve elencare gli indirizzi, e l'IP di rete può cambiare (DHCP).
  - **Opzione 1 — indirizzi fissati all'installazione.** `salotto.socket` con `ListenStream=127.0.0.1:3000` e `ListenStream=<IP rilevato>:3000`, `FreeBind=yes` (si lega anche se la rete non c'è ancora); il server prende i socket da systemd invece di aprirli. Pro: semplice, stessa politica di oggi. Contro: se il router dà un altro IP, il socket resta sul vecchio finché non si rilancia `./install.sh` (o si fissa l'IP con una prenotazione DHCP sul router).
  - **Opzione 2 — indirizzi aggiornati da soli.** Come la 1, più uno script del dispatcher di NetworkManager (in `/etc`, installato da te con sudo) che, quando l'indirizzo cambia, riscrive l'IP nel socket e lo riavvia. Pro: segue il DHCP senza interventi. Contro: un pezzo in più con privilegi, più difficile da provare, e un attimo di irraggiungibilità a ogni cambio.
  - In entrambi i casi la pagina «Salotto non risponde» con «Riprova» deve aspettare il primo avvio lento (Chrome compreso): va allungata l'attesa prima di dichiarare l'errore.
- **(a) App «Salotto» con permesso Accessibilità suo (macOS)**. Oggi il permesso va dato a Node.
  - **Opzione 1 — nessuna app, permesso a Node.** Pro: niente da costruire. Contro: aggiornando Node con Homebrew cambia il binario e il permesso può sparire (il doctor lo segnala, si ridà a mano).
  - **Opzione 2 — piccola app ponte del mouse** (applet AppleScript/JXA compilata sul Mac con `osacompile` e firmata localmente con `codesign -s -`), che riceve i comandi del mouse come oggi lo script JXA. Pro: il permesso resta legato all'app e sopravvive agli aggiornamenti di Node. Contro: più codice, e ogni volta che l'app si ricostruisce (aggiornamento del repo) il permesso va ridato.
- **Lock di istanza unica su Windows**: la prova «avvii simultanei sopra un lock vecchio» fallisce in CI su Windows (3 esecuzioni su 4); su Linux passa sempre. Leggendo il codice c'è una finestra stretta in cui, mentre due avvii si contendono un lock vecchio, un terzo può crearne uno nuovo: due vincitori. È logica comune anche a Debian (dove la prova passa): non l'ho cambiata. Da decidere se rivederla.
- **Prova «migrazione: il Chrome di una versione precedente…»** (Linux): fallita una volta in locale durante `npm test` completo, poi passata tre volte di fila da sola. Da tenere d'occhio.
- **Prova con Chrome reale su Ubuntu (CI)**: fallita una volta su tre (DevToolsActivePort non comparso in tempo); qui passa sempre. Sembra lentezza del runner.

## Note sulla CI

- Il repository è **pubblico**: i minuti di macOS e Windows su GitHub Actions non si pagano. Se diventasse privato, costerebbero circa 10 volte (macOS) e 2 volte (Windows) quelli di Linux: in quel caso conviene limitare la CI a `push` su `porting` e al lancio manuale.
- Sicurezza: `permissions: contents: read`, nessun segreto, niente `pull_request_target`, azioni bloccate a un commit (SHA) con il numero di versione in commento, `timeout-minutes` e `concurrency`.
- Le prove che richiedono schermo, systemd o permessi particolari si saltano con un messaggio che dice perché.
