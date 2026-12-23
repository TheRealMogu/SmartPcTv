# Installazione

Salotto si installa dal repository già clonato, con uno script per sistema. Nessun installatore commerciale, nessuna app firmata, mai `curl | bash`.

| Sistema | Script | Stato |
|---|---|---|
| Linux (Debian 13, GNOME/Wayland) | `./install.sh` | **Provato** (uso quotidiano) |
| macOS | `./install.sh` (lo stesso; `install-macos.sh` rimanda qui) | **Sperimentale: scritto, non provato** su un Mac vero |
| Windows 10/11 | `install.ps1` | **Sperimentale: scritto, non provato** su un Windows vero |

Su macOS e Windows la CI prova solo i pezzi simulati e l'installatore in modalità prova (`--dry-run` / `-DryRun`). «Scritto, non provato» vuol dire proprio questo: il codice c'è, ma nessuno lo ha ancora fatto girare su una macchina vera.

Opzioni comuni:

| Linux e macOS | Windows | Cosa fa |
|---|---|---|
| `--dry-run` | `-DryRun` | mostra cosa farebbe, senza cambiare nulla |
| `--uninstall` | `-Uninstall` | toglie servizio, avvio automatico e collegamenti; i dati restano |
| `--no-autostart` | `-NoAutostart` | niente avvio all'accesso |
| `--no-start` | `-NoStart` | non avvia Salotto alla fine |

Gli script si possono rilanciare quando si vuole: riscrivono gli stessi file. **Ciò che richiede privilegi non viene mai eseguito**: si stampa alla fine in un unico blocco, da copiare e lanciare a mano.

Prova finale, uguale per tutti: `npm run doctor` (oppure `salotto doctor`). Controlla Node, Chrome, cartella dati, porta, rete locale, servizio, input, permessi, audio e firewall; per ogni cosa che manca stampa la riga esatta per sistemarla. Non cambia nulla.

---

## Linux (Debian)

```bash
git clone https://github.com/TheRealMogu/SmartPcTv.git
```

```bash
cd SmartPcTv && ./install.sh
```

**Cosa installa o scrive (senza privilegi)**

- `npm ci` nella cartella del repository.
- Servizio utente `~/.config/systemd/user/salotto.service`: `Restart=on-failure` (riparte se cade, «Esci da Salotto» resta chiuso). Avvia Node direttamente (`node --import tsx src/main.ts`, il Node accanto all'npm stabile) invece di `npm start`, perché riceva i socket di systemd.
- Socket utente `~/.config/systemd/user/salotto.socket` (avvio dal telefono, vedi sotto): `127.0.0.1:3000` e l'indirizzo di rete locale del PC **rilevato in quel momento**. Se il servizio è già in esecuzione, l'installatore lo ferma un attimo perché il socket possa legarsi, poi lo riavvia.
- Avvio all'accesso: `~/.config/autostart/salotto.desktop`. Voce di menu in `~/.local/share/applications/`, copia sulla Scrivania se c'è.
- `ydotool.service` utente abilitato, se installato e fermo.
- Collegamento `~/.local/bin/salotto` (se la cartella esiste).
- Il servizio usa un npm con percorso stabile: se quello del terminale è di fnm o nvm, usa `/usr/bin/npm` (o avvisa se manca).

**Blocco con sudo (stampato, lo lanci tu)**, solo per ciò che manca:

- pacchetti: `ydotool` (recente in `trixie-backports`), `wireplumber`, `python3`, `curl`, `git`; Google Chrome dal pacchetto `.deb` ufficiale.
- regola udev per `/dev/uinput` (`/etc/udev/rules.d/70-salotto-uinput.rules`, `TAG+="uaccess"`), così ydotool crea il mouse virtuale senza root.
- firewall, solo se ufw o firewalld è attivo: **una** regola per la porta 3000, solo dalla rete locale rilevata in quel momento (rotta predefinita → rete dell'interfaccia; solo reti private). Mai reset né disattivazione del firewall.

**Node 22**: Debian 13 ha la 20. Va installata la 22 dai pacchetti ufficiali (nodejs.org o NodeSource) prima di `./install.sh`; l'installatore si ferma e lo dice.

**Accesso automatico a GNOME** (facoltativo, per un PC solo TV). Con sudo, lo lanci tu: modifica `/etc/gdm3/daemon.conf` (copia di sicurezza prima) e vale dal prossimo avvio.

```bash
sudo cp /etc/gdm3/daemon.conf /etc/gdm3/daemon.conf.prima-di-salotto
```

```bash
sudo sed -i "/^\[daemon\]/a AutomaticLoginEnable=true\nAutomaticLogin=$USER" /etc/gdm3/daemon.conf
```

Per tornare indietro: `sudo cp /etc/gdm3/daemon.conf.prima-di-salotto /etc/gdm3/daemon.conf`. In alternativa, dall'interfaccia: Impostazioni → Sistema → Utenti → Accesso automatico. Con l'accesso automatico il portachiavi di GNOME resta bloccato: Salotto non ne ha bisogno (Chrome usa `--password-store=basic` per il suo profilo dedicato).

**Fissare l'indirizzo del PC sul router (consigliato).** Il socket ascolta sull'indirizzo che il PC aveva quando hai lanciato `./install.sh`. Se il router gliene dà un altro (DHCP), il telefono non riesce più ad avviare Salotto da fermo finché non rilanci `./install.sh` (`npm run doctor` lo segnala: «salotto.socket ascolta su …, ma ora il PC ha …»). Per evitarlo, nella pagina del router cerca «prenotazione DHCP» (o «IP statico», «indirizzo riservato», «DHCP reservation»), scegli il PC dall'elenco dei dispositivi (o il suo indirizzo MAC) e assegnagli l'indirizzo che ha adesso. Poi riavvia il PC o rilancia `./install.sh`.

**Disinstallare**: `./install.sh --uninstall` (toglie anche il socket). Stampa anche le righe sudo per togliere la regola del firewall e quella udev.

---

## macOS (scritto, non provato)

```bash
git clone https://github.com/TheRealMogu/SmartPcTv.git
```

```bash
cd SmartPcTv && ./install.sh
```

**Cosa installa o scrive (senza privilegi)**

- Con Homebrew, solo se mancano: `node` e `google-chrome` (cask). Homebrew stesso non si installa da qui: segui le istruzioni del sito brew.sh.
- `npm ci`.
- LaunchAgent `~/Library/LaunchAgents/it.salotto.server.plist`: Node di Homebrew (percorso stabile), `RunAtLoad` (avvio all'accesso), `KeepAlive` con `SuccessfulExit=false` (riparte se cade, **«Esci da Salotto» resta chiuso**). Registro in `~/Library/Logs/Salotto/`.
- `~/Applications/Salotto.app`: piccola app AppleScript per il doppio clic; lancia `scripts/salotto-launch`. Non ha permessi suoi.

**Permesso Accessibilità (a mano, obbligatorio per il mouse)**. macOS **non permette di concederlo da uno script**. L'installatore apre la schermata giusta:

```bash
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
```

Lì: «+», poi Cmd+Maiusc+G, incolla il percorso di Node che l'installatore ha stampato (di solito `/opt/homebrew/bin/node`), «Apri», e attiva l'interruttore. Se aggiorni Node con Homebrew il permesso può andare perso: `npm run doctor` lo segnala, e si ripete il passo.

**Scelta attuale: nessuna app «Salotto» con un permesso suo, il permesso resta a Node.** Se il permesso sparisce dopo un aggiornamento di Node, **segnalalo**: la scelta si rivede dopo la prova sul MacBook (l'alternativa è una piccola app ponte del mouse, con il permesso legato all'app).

**Blocco con sudo (stampato)**: solo se il firewall di macOS è attivo. Il firewall di macOS è per applicazione, non per porta: si consente Node (`socketfilterfw --add` e `--unblockapp`).

**Disinstallare**: `./install.sh --uninstall`. Il permesso Accessibilità si toglie a mano dalla stessa schermata.

---

## Windows 10/11 (scritto, non provato)

In PowerShell (utente normale, non amministratore):

```powershell
git clone https://github.com/TheRealMogu/SmartPcTv.git
```

```powershell
cd SmartPcTv; powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**Cosa installa o scrive (senza privilegi)**

- `npm ci` con il Node di `C:\Program Files\nodejs` (percorso stabile).
- Attività pianificata «Salotto» per l'utente corrente (`-RunLevel Limited`, mai da amministratore), all'accesso. Lancia `scripts\salotto-win.ps1`, che fa da supervisore: riavvia Salotto se cade, lo riavvia subito dopo un aggiornamento dall'app, e **non lo riavvia dopo «Esci»**.
- Collegamenti «Salotto» nel menu Start e sul desktop (doppio clic: avvia o porta in primo piano).
- Il collegamento in Esecuzione automatica delle versioni precedenti si toglie (lo sostituisce l'attività).

Mouse, volume e «Sospendi» passano da **un solo processo PowerShell sempre attivo** (`scripts\bridge-win32.ps1`), non uno per pressione. «Sospendi» chiede la sospensione vera (`PowerState.Suspend`), non l'ibernazione.

**Blocco da amministratore (stampato)**: apri PowerShell come amministratore e incolla.

- `winget install` di Node LTS, Google Chrome e Git, solo se mancano (poi riapri PowerShell e rilancia `install.ps1`).
- firewall: **una** regola «Salotto» in ingresso, TCP 3000, solo dalla rete locale rilevata, **solo profilo Privato**, solo per `node.exe`. Mai disattivazione del firewall.
- se la rete di casa risulta «Pubblica», la riga per renderla Privata (solo se è davvero la rete di casa).

**Ibernazione**: se, nonostante tutto, «Sospendi» spegne invece di sospendere, `npm run doctor` stampa la riga per disattivare l'ibernazione (da amministratore): `powercfg /hibernate off`.

**Disinstallare**: `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall`. Stampa la riga da amministratore per togliere la regola del firewall.

---

## Avvio dal telefono

A PC spento serve il tasto fisico (il Wake-on-LAN è stato tolto di proposito).

**Linux, PC acceso e Salotto fermo** (per esempio dopo «Esci da Salotto»): aprendo l'app sul telefono Salotto parte da solo. Lo fa `salotto.socket` di systemd: ascolta su `127.0.0.1:3000` e sull'indirizzo di rete locale fissato all'installazione (mai su tutte le interfacce, `0.0.0.0`), e alla prima connessione avvia il servizio passandogli i socket già aperti. Il server li controlla e tiene solo il loopback e un indirizzo privato sulla porta giusta. Il socket parte con la sessione grafica (`graphical-session.target`), quindi serve l'accesso a GNOME (anche automatico, vedi sopra). La prima risposta arriva quando il server è pronto (qui, in prova, circa mezzo secondo; Chrome si apre dopo); la pagina «Salotto non risponde» compare solo dopo 10 s.

- Stato: `systemctl --user status salotto.socket`. Spegnere l'avvio dal telefono: `systemctl --user disable --now salotto.socket`.
- Se l'indirizzo del PC cambia: vedi «Fissare l'indirizzo del PC sul router» sopra.

macOS e Windows: niente avvio dal telefono, Salotto va avviato sul PC (o parte all'accesso).
