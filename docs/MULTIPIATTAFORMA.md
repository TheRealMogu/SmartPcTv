# Windows 11 e macOS: analisi

Il documento elenca ciò che era specifico di Linux, propone l'equivalente su Windows 11 e macOS e disegna lo strato `src/platform/`.

## Stato (dopo il via libera)

| Parte | Stato |
|---|---|
| `src/platform/` con interfaccia unica; Linux spostato dietro di essa | Fatto, comportamento invariato, provato |
| macOS: dati, Chrome, volume (`osascript`), sospendi/spegni (`pmset`), mouse (ponte JXA `scripts/pointer-darwin.js`), `install-macos.sh` | Scritto, **non provato su un Mac**: sono provati solo i pezzi puri (lettura del volume, ricerca di Chrome, protocollo del mouse, comandi lanciati) |
| Windows 11: dati, Chrome, volume (`scripts/volume-win32.ps1`), sospendi/spegni, mouse (`scripts/pointer-win32.ps1`), `install.ps1` | Scritto, **non provato su un Windows**: stessa limitazione |
| Uscita audio su Windows e macOS | Non fatta: la voce sparisce dall'interfaccia (`audio: null`) |
| Scorciatoia globale e Wake-on-LAN su Windows e macOS | Non fatti (facoltativi) |
| Uso di Chrome (DevTools), server, telefono, TV | Indipendenti dal sistema: invariati |

Prima di dichiarare il supporto serve una prova su una macchina vera per ciascun sistema.

## Analisi iniziale

## 1. Cosa è specifico di Linux oggi

| # | Area | Oggi (Linux) | Dove |
|---|------|--------------|------|
| 1 | Mouse e cursore | `ydotoold` + `/dev/uinput`, ponte `uinput-bridge.py` | `src/input.ts`, `scripts/uinput-bridge.py` |
| 2 | Volume | `wpctl` (PipeWire) | `src/volume.ts` |
| 3 | Uscita audio | `wpctl status` e `wpctl set-default` | `src/audio.ts` |
| 4 | Wake-on-LAN | `nmcli`, `ethtool`, file `.link` di systemd | `scripts/wol-setup.sh` |
| 5 | Scorciatoia globale | `gsettings` (GNOME), Ctrl+Alt+H | `scripts/home-shortcut.sh` |
| 6 | Avvio automatico e servizio | servizio utente systemd + `.desktop` in autostart | `install.sh` |
| 7 | Voce di menu e icona | file `.desktop`, `gio`, `xdg-user-dir` | `install.sh` |
| 8 | Sospensione e spegnimento | `systemctl suspend` e `poweroff` (polkit), `busctl` per i permessi | `src/power.ts` |
| 9 | Ricerca di Chrome | nome fisso `google-chrome-stable` | `src/config.ts` |
| 10 | Percorso del profilo e dei dati | `~/.config/salotto/` | `src/config.ts` |
| 11 | Cursore grande, niente blocco schermo | `gsettings` | `scripts/cursor-size.sh`, `scripts/power-setup.sh` |
| 12 | Indirizzo, MAC e broadcast | lettura delle interfacce e di `/sys/class/net` | `src/network.ts`, `src/discovery.ts` |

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
| Sospendi | `rundll32.exe powrprof.dll,SetSuspendState 0,1,0` (attenzione: con l'ibernazione attiva ibernare) | `pmset sleepnow` |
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

### 2.7 Wake-on-LAN e rete

| | Windows 11 | macOS |
|---|---|---|
| Attivazione | Proprietà della scheda (*Riattiva con pacchetto magic*) via `Set-NetAdapterPowerManagement` | Impostazione *Riattiva per accesso alla rete* (`pmset womp 1`) |
| Limite | Non sempre disponibile con il Wi-Fi | Su portatili spesso solo con alimentazione collegata |
| Dipendenze | PowerShell come amministratore | `sudo pmset` |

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

Il lavoro su Windows e macOS è fermo: resta sperimentale e non provato.
