# Windows 11 e macOS: analisi

Il documento elenca ciò che era specifico di Linux, propone l'equivalente su Windows 11 e macOS e disegna lo strato `src/platform/`.

## Stato (porting)

Installazione per sistema: [INSTALLAZIONE.md](INSTALLAZIONE.md). Avanzamento, verifiche e domande: [PORTING-STATO.md](PORTING-STATO.md).

| Parte | Stato |
|---|---|
| `src/platform/` con interfaccia unica; Linux spostato dietro di essa (processi, rotta, strumenti, servizio compresi) | Fatto, comportamento invariato, **provato** su Linux |
| Riconoscimento del Chrome di Salotto senza `/proc` (`ps` su macOS, `Get-CimInstance` su Windows) | Scritto, provato solo con sistemi simulati |
| Indirizzo del QR: rotta predefinita, interfacce virtuali escluse per sistema | Scritto, provato con interfacce simulate |
| Aggiornamento dall'app: `systemctl --user` / `launchctl kickstart` / supervisore dell'attività pianificata | Linux invariato e provato; macOS e Windows simulati |
| Installatori (`install.sh` Linux e macOS, `install.ps1`) con `--dry-run`, `--uninstall`, privilegi stampati | Linux provato in contenitore (stessi file di prima, più il socket di systemd e Node diretto nel servizio); macOS e Windows solo in modalità prova nella CI |
| Linux: avvio dal telefono con il socket di systemd (indirizzi fissati all'installazione, mai `0.0.0.0`) | Provato in contenitore con `systemd-socket-activate`; non provato con il systemd utente di una sessione GNOME vera |
| `npm run doctor` | Provato su Linux; macOS e Windows simulati |
| macOS: LaunchAgent, Chrome, volume (`osascript`), sospendi (`pmset sleepnow`), mouse (ponte JXA, Accessibilità), app per il doppio clic | **Scritto, non provato su un Mac** |
| Windows: attività pianificata con supervisore, un solo PowerShell per mouse/volume/sospensione (`scripts/bridge-win32.ps1`), firewall Privato | **Scritto, non provato su un Windows** |
| Uscita audio su Windows e macOS | Non fatta: la voce sparisce dall'interfaccia (`audio: null`) |
| Scorciatoia globale su Windows e macOS | Non fatta (facoltativa) |
| Uso di Chrome (DevTools), server, telefono, TV | Indipendenti dal sistema: invariati |

Prima di dichiarare il supporto serve una prova su una macchina vera per ciascun sistema.

## Analisi iniziale

## 1. Cosa è specifico di Linux oggi

| # | Area | Oggi (Linux) | Dove |
|---|------|--------------|------|
| 1 | Mouse e cursore | `ydotoold` + `/dev/uinput`, ponte `uinput-bridge.py` | `src/input.ts`, `scripts/uinput-bridge.py` |
| 2 | Volume | `wpctl` (PipeWire) | `src/volume.ts` |
| 3 | Uscita audio | `wpctl status` e `wpctl set-default` | `src/audio.ts` |
| 4 | Scorciatoia globale | `gsettings` (GNOME), Ctrl+Alt+H | `scripts/home-shortcut.sh` |
| 5 | Avvio automatico e servizio | servizio utente systemd + `.desktop` in autostart | `install.sh` |
| 6 | Voce di menu e icona | file `.desktop`, `gio`, `xdg-user-dir` | `install.sh` |
| 7 | Sospensione e spegnimento | `systemctl suspend` e `poweroff` (polkit), `busctl` per i permessi | `src/power.ts` |
| 8 | Ricerca di Chrome | nome fisso `google-chrome-stable` | `src/config.ts` |
| 9 | Percorso del profilo e dei dati | `~/.config/salotto/` | `src/config.ts` |
| 10 | Cursore grande, niente blocco schermo | `gsettings` | `scripts/cursor-size.sh`, `scripts/power-setup.sh` |
| 11 | Indirizzo di rete locale | lettura delle interfacce e di `/proc/net/route` | `src/network.ts`, `src/discovery.ts` |

Non sono legati a Linux: server Fastify/WebSocket, CDP verso Chrome, classificatore del contesto, controlli video, interfaccia del telefono e della TV, abbinamento e token.

## 2. Equivalenti proposti

### 2.1 Mouse e cursore

| | Windows 11 | macOS |
|---|---|---|
| Come | `SendInput` (movimento relativo, clic, rotellina) | `CGEventCreateMouseEvent` / `CGEventPost` (Quartz) |
| Come lo si chiama da Node | Modulo nativo (N-API) o piccolo eseguibile ausiliario; alternativa: PowerShell con `Add-Type` (lenta) | Modulo nativo o piccolo eseguibile Swift |
| Pro | Nessun permesso speciale per app non elevate | API stabile e documentata |
| Contro | Non agisce sulle finestre di app elevate (UAC) | Richiede il permesso *Accessibilità* all'app, concesso a mano dall'utente |
| Dipendenze | Toolchain per il modulo nativo, o un binario precompilato firmato | Come sopra, più firma e notarizzazione per distribuirlo |

Il cursore reale del sistema resta l'approccio giusto: si vede su qualunque pagina, a schermo intero.

### 2.2 Volume e uscita audio

| | Windows 11 | macOS |
|---|---|---|
| Volume | Core Audio (`IAudioEndpointVolume`) | `osascript -e "set volume output volume N"` o CoreAudio |
| Elenco e scelta uscita | Core Audio per l'elenco; per cambiare il predefinito non esiste API pubblica semplice (strumenti come `nircmd` o `AudioDeviceCmdlets` usano interfacce non documentate) | `SwitchAudioSource` (Homebrew) o CoreAudio (`kAudioHardwarePropertyDefaultOutputDevice`) |
| Pro | Elenco e volume affidabili | Volume con una riga, nessuna dipendenza |
| Contro | Cambio dell'uscita fragile (API non documentata) | Cambio dell'uscita richiede uno strumento esterno o codice nativo |
| Dipendenze | Modulo nativo o PowerShell con modulo esterno | Homebrew per `SwitchAudioSource`, oppure codice nativo |

Proposta: all'inizio volume su entrambe, scelta dell'uscita come funzione facoltativa che si nasconde se non disponibile.

### 2.3 Sospensione e spegnimento

| | Windows 11 | macOS |
|---|---|---|
| Sospendi | `Application.SetSuspendState(Suspend)` dal ponte PowerShell (prima: `rundll32 … SetSuspendState`, che con l'ibernazione attiva ibernava) | `pmset sleepnow` |
| Spegni | `shutdown /s /t 0` | `osascript -e 'tell app "System Events" to shut down'` |
| Pro | Comandi di sistema, nessun privilegio extra | Idem |
| Contro | Il comando di sospensione dipende dall'impostazione di ibernazione | Lo spegnimento via System Events chiede il permesso *Automazione* |
| Dipendenze | Nessuna | Nessuna |

### 2.4 Avvio automatico, servizio e voce di menu

| | Windows 11 | macOS |
|---|---|---|
| Avvio al login | Collegamento in `shell:startup`, oppure Utilità di pianificazione con trigger al login | LaunchAgent (`~/Library/LaunchAgents/*.plist`) |
| Voce di menu | Collegamento `.lnk` nel menu Start | Applicazione `.app` minima (script) in `~/Applications` |
| Pro | Semplice, per utente, senza amministratore | LaunchAgent gestisce riavvio e log |
| Contro | Il collegamento non riavvia il processo se cade (serve l'Utilità di pianificazione) | Creare una `.app` che lancia Node richiede firma per evitare avvisi |
| Dipendenze | PowerShell per creare i collegamenti | `launchctl`, `plutil` |

### 2.5 Ricerca di Chrome e percorso dei dati

| | Windows 11 | macOS |
|---|---|---|
| Chrome | `%ProgramFiles%\Google\Chrome\Application\chrome.exe`, poi `%LocalAppData%`, poi registro (`App Paths`) | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| Dati e profilo | `%AppData%\Salotto\` (profilo dedicato in una sottocartella) | `~/Library/Application Support/Salotto/` |
| Pro | Percorsi prevedibili | Percorso unico |
| Contro | Installazioni per utente o per macchina | Chrome può stare in `~/Applications` |
| Dipendenze | Nessuna | Nessuna |

Resta valido: mai il profilo personale (`%LocalAppData%\Google\Chrome` e `~/Library/Application Support/Google/Chrome`).

### 2.6 Scorciatoia globale

| | Windows 11 | macOS |
|---|---|---|
| Come | `RegisterHotKey` da un piccolo processo ausiliario, oppure AutoHotkey | `CGEventTap` o `RegisterEventHotKey` (Carbon) da un processo ausiliario |
| Pro | `RegisterHotKey` non richiede permessi | `RegisterEventHotKey` non richiede *Accessibilità* |
| Contro | Serve un processo residente | Idem; `CGEventTap` richiede *Accessibilità* |
| Dipendenze | Binario ausiliario o AutoHotkey | Binario ausiliario |

La scorciatoia è facoltativa: l'overlay Home/Indietro nelle pagine e il telefono bastano.

Ogni comando con privilegi resta a carico dell'utente, come oggi.

## 3. Strato `src/platform/`

Un'interfaccia sola, scelta all'avvio dal sistema operativo. Il resto del codice non conosce più `ydotool`, `wpctl` o `systemctl`.

```ts
// src/platform/index.ts
export interface Platform {
  readonly id: "linux" | "win32" | "darwin";
  input: PointerInput;          // muovi, clic, rotellina
  volume: VolumeControl;        // leggi, cambia a passi
  audio: AudioOutputs | null;   // elenco, scelta (null se non disponibile)
  power: PowerControl;          // sospendi, spegni, permessi
  autostart: Autostart;         // attiva, disattiva, voce di menu
  chrome: ChromeLocator;        // eseguibile e cartella del profilo dedicato
  hotkey: GlobalHotkey | null;  // scorciatoia globale (facoltativa)
  dataDir(): string;
}
```

| Modulo | Linux (oggi, da spostare) | Windows 11 | macOS |
|---|---|---|---|
| `input` | `ydotoold` (`src/input.ts`) | `SendInput` | Quartz |
| `volume` | `wpctl` | Core Audio | `osascript` |
| `audio` | `wpctl status` | Core Audio | CoreAudio / `SwitchAudioSource` |
| `power` | `systemctl` | `powrprof`, `shutdown` | `pmset`, System Events |
| `autostart` | systemd utente + `.desktop` | Start-up / Utilità di pianificazione | LaunchAgent |
| `chrome` | `google-chrome-stable` | ricerca in `Program Files` | `/Applications` |
| `hotkey` | `gsettings` GNOME | `RegisterHotKey` | `RegisterEventHotKey` |
| `dataDir` | `~/.config/salotto` | `%AppData%\Salotto` | `~/Library/Application Support/Salotto` |

Regole dello strato:

- **Un file per sistema** (`linux.ts`, `win32.ts`, `darwin.ts`) e un `index.ts` che sceglie con `process.platform`.
- **Nessun codice nuovo senza prove**: le funzioni pure (lettura di `wpctl status`, ricerca di Chrome) si provano con dati d'esempio; le chiamate al sistema si iniettano come oggi in `media.ts`.
- **Capacità dichiarate**: ciò che una piattaforma non sa fare (`audio`, `hotkey`) è `null`, e l'interfaccia nasconde la voce invece di fallire.
- **Regole invariate**: solo locale, nessun dato di rete reale, mai il profilo Chrome personale, niente comandi privilegiati lanciati dal programma.

## 4. Ordine suggerito

1. Estrarre l'interfaccia e spostare il codice Linux dietro `platform/linux.ts` senza cambiare comportamento (le prove esistenti restano verdi).
2. macOS: Chrome, dati, volume, sospensione, avvio. Poi il mouse (permesso Accessibilità).
3. Windows 11: gli stessi punti, poi il mouse con `SendInput`.
4. Uscita audio e scorciatoia globale per ultime, facoltative.
5. Un `install` per sistema (`install.sh`, `install.ps1`, versione macOS).

## 5. Rischi e punti aperti

| Tema | Rischio |
|---|---|
| Moduli nativi | Aggiungono compilazione e firma; meglio un binario piccolo e verificabile |
| Permessi macOS | Accessibilità e Automazione si concedono a mano: serve una pagina guidata al primo avvio |
| DRM | Su Windows e macOS i video protetti si comportano come su Linux: i controlli via `<video>` possono non rispondere |
| Test | Nessuna macchina Windows o macOS è disponibile in questo ambiente: serve qualcuno che provi |
| Manutenzione | Tre piattaforme triplicano i casi da verificare a ogni versione di Chrome |

Windows e macOS restano sperimentali finché non sono provati su macchine vere.
