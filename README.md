# Salotto

Una home in stile smart TV su un PC collegato a un monitor o a una TV, comandata dal tuo telefono.

![Node 22](https://img.shields.io/badge/Node-22-5FA04E?logo=node.js&logoColor=white)
![Licenza MIT](https://img.shields.io/badge/licenza-MIT-blue)
![Linux](https://img.shields.io/badge/Linux-GNOME%20%2F%20Wayland-333?logo=linux&logoColor=white)

*English: [README.en.md](README.en.md)*

![Home di Salotto sulla TV](docs/img/home-tv.png)

## Cosa fa

- Mostra sulla TV una griglia con i tuoi siti e li apre in Google Chrome a schermo intero.
- Il telefono diventa il telecomando (app web, installabile sulla schermata Home): scorri per spostarti, tocca per OK.
- Un interruttore *Mouse* trasforma la superficie in trackpad; c'è anche la tastiera.
- Gestione dei siti dal telefono o dal PC: aggiungi, rinomina, riordina.
- Testo leggibile dal divano: zoom di partenza più alto per tutti i siti, regolabile e ricordato per dominio.
- *Dominio dinamico*: ritrova un sito che cambia indirizzo, verificando una firma che scegli tu.
- Volume, uscita audio, sospensione, spegnimento e aggiornamento dal divano.
- Tutto in locale: nessun account, nessun servizio esterno.

## Requisiti

| Cosa | Note |
|---|---|
| Sistema | Linux (testato su Debian con GNOME/Wayland) |
| Node.js | 22 o successivo |
| Browser | Google Chrome (`google-chrome-stable`) |
| Mouse virtuale | `ydotool` con il servizio utente attivo e accesso a `/dev/uinput` |
| Audio | PipeWire (`wpctl`) |
| Telefono | Il tuo telefono, iPhone o Android, con un browser moderno |
| Rete | PC e telefono sulla stessa rete locale |

Windows e macOS: sperimentale. Le prove automatiche girano in CI anche su macOS e Windows, ma su un Mac o un PC Windows veri non è ancora provato (vedi [Altri sistemi](#altri-sistemi)).

## Installazione

Prima i prerequisiti di sistema (una volta sola, con `sudo`). Il permesso su `/dev/uinput` serve a `ydotool` per muovere il cursore senza essere root:

```bash
echo 'KERNEL=="uinput", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-salotto-uinput.rules
```

```bash
sudo udevadm control --reload-rules && sudo udevadm trigger
```

```bash
systemctl --user enable --now ydotool.service
```

Node.js 22, Google Chrome e `ydotool` si installano con il gestore di pacchetti della tua distribuzione (su Debian `ydotool` recente è nei backports).

Poi Salotto:

```bash
git clone https://github.com/TheRealMogu/SmartPcTv.git
```

```bash
cd SmartPcTv
```

```bash
./install.sh
```

`install.sh` installa le dipendenze, mette **Salotto** nel menu delle applicazioni e crea il servizio utente con l'avvio al login e il socket che, con Salotto fermo, lo fa partire quando apri l'app sul telefono (indirizzo del PC fissato all'installazione: conviene una prenotazione DHCP sul router, vedi [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md)). Opzioni: `./install.sh --no-autostart` (senza avvio automatico), `./install.sh --uninstall` (toglie tutto, i dati restano in `~/.config/salotto/`).

Chrome usa un profilo dedicato (`~/.config/salotto/chrome-profile`): il tuo profilo Chrome di tutti i giorni non viene toccato. Eventuali estensioni (per esempio un adblocker) le installi lì, una volta.

## Primo avvio e collegamento del telefono

1. Apri **Salotto** dal menu delle applicazioni (dopo il prossimo login parte da solo).
2. La TV mostra un QR valido 5 minuti. Inquadralo con la fotocamera del telefono e apri il link.
3. Aggiungi la pagina alla schermata Home (iPhone: *Condividi → Aggiungi a Home*; Android: menu del browser → *Aggiungi a schermata Home*). Da lì in poi basta l'icona.

Il QR compare da solo sulla home quando nessun telefono è collegato (dopo un riavvio lascia qualche secondo a un telefono già abbinato per ricollegarsi) e si richiude quando un telefono si collega. Per abbinarne un altro usa il pulsante QR in alto sulla home della TV.

## Uso quotidiano

![Telecomando: superficie, Mouse acceso, tastiera](docs/img/telecomando.png)

| Gesto o tasto | Cosa fa |
|---|---|
| Scorri sulla superficie | Un passo nella direzione: il bordo bianco si sposta tra schede e pulsanti |
| Tocca la superficie | OK; durante un video, play/pausa |
| Indietro, Home, Play/Pausa | Pagina precedente, home di Salotto, video |
| Tastiera | Ciò che scrivi compare subito sul PC; *Invio* conferma. Con un sito aperto, nello stesso pannello c'è la riga *Zoom* (− e +) |
| Due dita | Scorrono la pagina, subito, anche con Mouse spento |
| Mouse | Acceso: trascina = cursore, tocca = clic |
| Vol−, Vol+ | Volume del PC |

Su iPhone (iOS 18 o successivo) il telefono vibra a ogni passo; si spegne da *Impostazioni, Vibrazione*.

Le impostazioni si aprono dalla rotellina sulla home: si usano con il telecomando, oppure con mouse e tastiera sul PC.

![Impostazioni sulla TV](docs/img/impostazioni-tv.png)

- *I miei siti*: aggiungi, modifica, riordina, zoom, *Dominio dinamico*.
- *Telecomando e telefoni*: abbina o rimuovi un telefono.
- *Sistema*: timer di sospensione, zoom di partenza dei siti e azzeramento degli zoom per sito, uscita audio, aggiornamenti, *Esci da Salotto*, sospendi, spegni.

Dettagli, funzioni facoltative (cursore grande, scorciatoia da tastiera) e file di dati: [docs/MANUALE.md](docs/MANUALE.md).

## Aggiornamento

Dalla TV: *Impostazioni, Sistema, Aggiornamenti*. Salotto mostra le novità del repository da cui l'hai clonato e parte solo dopo la conferma; alla fine si riavvia da solo. Se un passo fallisce resta la versione di prima.

L'aggiornamento esegue il codice pubblicato sul repository: se usi un tuo fork, proteggi l'account con la verifica in due passaggi.

A mano (anche da una versione senza il pulsante): ferma il servizio e chiudi la finestra di Chrome di Salotto (`Alt+F4`).

```bash
systemctl --user stop salotto.service
```

```bash
git pull
```

```bash
./install.sh
```

```bash
systemctl --user start salotto.service
```

Se Salotto trova ancora aperto un Chrome di una versione precedente, prova a chiuderlo da solo; se non può, non ne apre un secondo e mostra sulla TV «Chiudi Chrome di Salotto e riavvia».

## Sicurezza

- Il server ascolta solo su `127.0.0.1` e sull'indirizzo di rete locale del PC, mai su `0.0.0.0`. Non apre porte verso Internet.
- Ogni richiesta richiede il token di un dispositivo abbinato; sul PC resta solo la sua impronta.
- Il traffico in rete locale è HTTP senza TLS: usalo su una rete di casa fidata.

Controlli completi e rischi residui: [docs/SICUREZZA.md](docs/SICUREZZA.md).

## Altri sistemi

| Sistema | Installazione | Stato |
|---|---|---|
| Linux (Debian, GNOME/Wayland) | `./install.sh` | Provato |
| macOS | `./install.sh` | Sperimentale: prove automatiche verdi in CI, non provato su un Mac |
| Windows 10/11 | `install.ps1` | Sperimentale: prove automatiche verdi in CI, non provato su un Windows |

Ogni installatore ha la modalità prova (`--dry-run` / `-DryRun`) e la disinstallazione; i comandi con privilegi si stampano, non si eseguono. Controllo finale: `npm run doctor`. Dettagli: [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md); stato e analisi: [docs/MULTIPIATTAFORMA.md](docs/MULTIPIATTAFORMA.md).

## Licenza

MIT © Luca Magugliani. Vedi [LICENSE](LICENSE). Per contribuire: [CONTRIBUTING.md](CONTRIBUTING.md).
