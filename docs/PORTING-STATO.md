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
  - Prove: `test/doctor.test.ts` (tre sistemi simulati), `test/install.test.ts` (la prova non scrive nulla; sudo e comandi da amministratore solo stampati; firewall mai reset).

## Verificato

| Cosa | Dove |
|---|---|
| `npm test` | Linux (contenitore senza schermo): verde tranne `dpad-real`, che dipende dall'ambiente (finestra headless alta 487 px) |

## Da provare (sulla macchina vera)

- Tutto ciò che riguarda macOS e Windows oltre alla CI (scritto, non provato).
- `install.sh` su Debian vero (provato solo in un contenitore e con HOME finta).

## Domande aperte

- **Lock di istanza unica su Windows**: la prova «avvii simultanei sopra un lock vecchio» è fallita una volta su due in CI (Windows). Leggendo il codice c'è una finestra stretta in cui, mentre due avvii si contendono un lock vecchio, un terzo può crearne uno nuovo: due vincitori. È logica comune anche a Debian (dove la prova passa): non l'ho cambiata. Da decidere se rivederla.
- **Prova «migrazione: il Chrome di una versione precedente…»** (Linux): fallita una volta in locale durante `npm test` completo, poi passata tre volte di fila da sola. Da tenere d'occhio.
- **Prova con Chrome reale su Ubuntu (CI)**: fallita una volta su tre (DevToolsActivePort non comparso in tempo); qui passa sempre. Sembra lentezza del runner.

## Note sulla CI

- Il repository è **pubblico**: i minuti di macOS e Windows su GitHub Actions non si pagano. Se diventasse privato, costerebbero circa 10 volte (macOS) e 2 volte (Windows) quelli di Linux: in quel caso conviene limitare la CI a `push` su `porting` e al lancio manuale.
- Sicurezza: `permissions: contents: read`, nessun segreto, niente `pull_request_target`, azioni bloccate a un commit (SHA) con il numero di versione in commento, `timeout-minutes` e `concurrency`.
- Le prove che richiedono schermo, systemd o permessi particolari si saltano con un messaggio che dice perché.
