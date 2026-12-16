# Salotto

Una home da Smart TV sul mini PC Debian, comandata dal telefono come telecomando, trackpad e tastiera, con Chrome vero dietro.

![Node 22](https://img.shields.io/badge/Node-22-5FA04E?logo=node.js&logoColor=white)
![Licenza MIT](https://img.shields.io/badge/licenza-MIT-blue)
![Linux](https://img.shields.io/badge/Linux-Debian%2013-A81D33?logo=debian&logoColor=white)

![Home TV di Salotto](docs/img/home-tv.png)

## In 30 secondi

- **Cosa fa**: mostra sulla TV una home con i tuoi siti e li apre in Chrome a schermo intero.
- **Come si usa**: il telefono è il telecomando. Un QR lo collega, poi basta l'icona sulla Home.
- **Cosa serve**: un PC Linux (provato su Debian 13 con GNOME su Wayland), Node 22 e Google Chrome.
- **Dove gira**: tutto in locale. Nessun account, nessun servizio esterno.

## Indice

[Funzioni](#funzioni) · [Come funziona](#come-funziona) · [Requisiti](#requisiti) · [Installazione](#installazione) · [Primo avvio](#primo-avvio-e-qr) · [Telecomando](#il-telecomando) · [Siti](#gestione-dei-siti-e-dominio-dinamico) · [Impostazioni](#impostazioni-sulla-tv) · [Sicurezza](#sicurezza) · [Problemi comuni](#problemi-comuni) · [Roadmap](#roadmap) · [Licenza](#licenza)

## Funzioni

| Funzione | Dettaglio |
|---|---|
| Home TV | Griglia dei siti, ora, stato del telefono, QR, impostazioni, alimentazione |
| Telecomando semplice | Una superficie grande: scorri per spostarti, tocca per OK. Sotto, sette tasti |
| Mouse | Un interruttore: la superficie diventa un trackpad (trascina, tocca, due dita per scorrere) |
| Vibrazione | Un colpetto a ogni passo e a ogni OK, due al bordo (iPhone con iOS 18 o successivo) |
| Siti | Aggiungi, rinomina, riordina, rimuovi, zoom per sito |
| Dominio dinamico | Ritrova un sito che cambia indirizzo, partendo da una firma |
| Impostazioni per la TV | Si usano con frecce e OK, oppure con mouse e tastiera sul PC |
| Sistema | Timer di sospensione, uscita audio, sospendi, esci, spegni |

![Impostazioni TV](docs/img/impostazioni-sistema.png)

## Come funziona

```mermaid
flowchart LR
  A[Telefono<br/>app web] -- Wi-Fi, WebSocket --> B[Server Node<br/>Salotto]
  B -- DevTools --> C[Chrome<br/>profilo dedicato]
  B -- uinput, wpctl, systemctl --> D[Linux<br/>Debian + GNOME]
  C --> E[TV]
  D --> E
```

Il telefono parla solo con il server Salotto. Il server legge la scheda attiva di Chrome e muove il cursore del sistema.

## Requisiti

| Cosa | Note |
|---|---|
| Sistema | Debian 13 con GNOME su Wayland (provato). Altre distribuzioni simili dovrebbero andare |
| Node.js | 22 o successivo |
| Browser | Google Chrome (`google-chrome-stable`) |
| Mouse virtuale | `ydotool` e permesso su `/dev/uinput` |
| Audio | PipeWire con `wpctl` |
| Rete | PC e telefono sulla stessa rete locale |

## Installazione

```bash
git clone https://github.com/TheRealMogu/SmartPcTv.git
cd SmartPcTv
npm ci
./install.sh
```

<details>
<summary>Dettagli dell'installazione</summary>

I prerequisiti di sistema si installano una volta, con `sudo`, a mano:

| Cosa | Perché |
|---|---|
| Node.js 22, Google Chrome | il server e il browser |
| `ydotool` da `trixie-backports` e `systemctl --user enable --now ydotool.service` | muovere il cursore su Wayland |
| regola udev `uaccess` su `/dev/uinput` | `ydotoold` lavora senza essere root, senza gruppo `input` |

`install.sh` mette Salotto nel menu delle applicazioni, crea il servizio utente `salotto.service` e l'avvio al login. Si può rilanciare dopo ogni aggiornamento.

Opzioni: `--no-autostart` salta l'avvio automatico, `--uninstall` toglie tutto e lascia i dati.

Chrome usa solo il profilo dedicato `~/.config/salotto/chrome-profile`. Gli adblocker si installano lì, una volta. Il profilo personale non viene toccato.

</details>

### Aggiornamento

Sulla TV, con il telecomando o dal PC: *Impostazioni, Sistema, Aggiornamenti*. Salotto cerca su `origin` (il repository già configurato), mostra quante modifiche nuove ci sono sul branch attuale e i loro titoli, e parte solo dopo la conferma. Ogni passo compare sulla TV; alla fine il servizio si riavvia e la TV riprende da sola.

- Vale solo per la TV e il PC: l'app del telefono non ha questa funzione e il server la rifiuta.
- Non parte se nella cartella ci sono modifiche locali ai file del progetto, o commit che su `origin` mancano.
- Le dipendenze si reinstallano solo se è cambiato `package-lock.json`, con il Node di sistema (`/usr/bin/node`, 22 o più).
- Se un passo prima del riavvio fallisce, resta la versione di prima e la TV mostra l'errore.
- Serve il servizio creato da `install.sh`. I file di avvio non vengono riscritti: se una versione nuova li cambia, rilancia `./install.sh`.

L'aggiornamento esegue il codice che sta su GitHub: proteggi l'account con la verifica in due passaggi (2FA). Vedi [docs/SICUREZZA.md](docs/SICUREZZA.md).

#### A mano, da una versione senza questo pulsante

Prima di aggiornare ferma il servizio e chiudi il Chrome di Salotto:

```bash
systemctl --user stop salotto.service
```

Poi chiudi la finestra di Chrome di Salotto (schermo intero: `Alt+F4`), aggiorna (`git pull`, `npm ci`, `./install.sh`) e riavvia il servizio.

Motivo: il Chrome aperto dalla versione precedente non scrive il file con cui Salotto lo riconosce. Se lo trova ancora aperto, Salotto prova a chiuderlo da solo, ma solo dopo aver verificato che usi esattamente il profilo dedicato. Se non ci riesce, non apre un secondo Chrome e mostra sulla TV «Chiudi Chrome di Salotto e riavvia».

## Primo avvio e QR

Al primo avvio la TV mostra un QR valido 5 minuti. Inquadralo con la fotocamera, apri il link e scegli *Condividi, Aggiungi a Home*.

Il QR compare da solo solo se non c'è nessun telefono abbinato. Resta sempre raggiungibile dal pulsante QR nella barra in alto della TV. Il PC stesso ("Questo PC") non conta come telefono.

## Il telecomando

![Telecomando: superficie, Mouse acceso, tastiera](docs/img/telecomando.png)

| Gesto o tasto | Cosa fa |
|---|---|
| Scorri sulla superficie | Un passo nella direzione: il bordo bianco si sposta tra schede e pulsanti |
| Tocca la superficie | OK: clic sull'elemento con il bordo; durante un video, play/pausa |
| Indietro, Home, Play/Pausa | Pagina precedente, home di Salotto, video |
| Tastiera | Apre un campo: ciò che scrivi compare subito sul PC. *Invio* conferma, *Chiudi* lascia il testo |
| Mouse | Acceso: trascina = cursore, tocca = clic, due dita = scorri. Resta acceso finché non lo spegni |
| Vol−, Vol+ | Volume del PC |

Se l'elemento successivo è fuori schermo, Salotto porta in vista quello. Se in quella direzione non c'è altro, il bordo resta fermo e il telefono dà due colpetti. Con un video in riproduzione o a schermo intero le frecce vanno dritte al player: di solito destra e sinistra spostano di qualche secondo.

La vibrazione si spegne da *Impostazioni, Vibrazione*. Serve un iPhone con iOS 18 o successivo; altrove non succede nulla. Lo zoom di un sito si cambia dalla scheda del sito.

## Gestione dei siti e Dominio dinamico

I siti si gestiscono da *Impostazioni, I miei siti*, sul telefono o sul PC. All'inizio ci sono alcune tile di servizi pubblici comuni (video, streaming): sono solo un punto di partenza, le modifichi o le togli come vuoi. Nessuna impostazione di Dominio dinamico è preconfigurata: firma, riserve e pagine di riferimento le inserisci tu.

Con *Dominio dinamico* indichi una **firma**: parole che compaiono nella pagina vera. Se l'indirizzo cambia, Salotto prova l'ultimo valido, lo storico, gli indirizzi di riserva e le pagine di riferimento. Non apre mai un indirizzo la cui pagina non contiene la firma.

## Impostazioni sulla TV

La rotellina nella barra della Home apre le impostazioni a misura di TV. Sezioni: I miei siti, Sfondo, Telecomando e telefoni, Audio, Sistema.

| Tasto | Azione |
|---|---|
| Frecce | Sposta il focus (sempre visibile) |
| OK | Sceglie; tenuto premuto su un sito, lo riordina |
| Indietro | Torna alla sezione, poi alla Home |

C'è anche il modo Compatto, più denso, per lavorare dal PC.

## Sicurezza

<details>
<summary>Solo rete locale, token, cosa Salotto non fa</summary>

- Il server ascolta su `127.0.0.1` e sull'indirizzo di rete locale, mai su `0.0.0.0`.
- Ogni richiesta e ogni WebSocket richiedono il token di un dispositivo abbinato, anche dal PC. Si controllano anche `Host` e `Origin`.
- Ogni dispositivo ha un suo token. Sul server resta solo l'impronta (`devices.json`, permessi 0600).
- Dopo troppi tentativi sbagliati l'indirizzo viene bloccato per un minuto.

**Cosa non fa**: non apre porte verso Internet, non cambia il firewall né servizi di sistema, non raccoglie dati, non contatta server esterni (salvo i siti che apri tu, la ricerca dei domini dinamici e `origin` quando cerchi gli aggiornamenti). Il traffico in rete locale è HTTP, senza TLS: va bene su una rete di casa fidata.

Per togliere un telefono: *Impostazioni, Telecomando e telefoni, Rimuovi*. Tabella completa dei controlli in [docs/SICUREZZA.md](docs/SICUREZZA.md).

</details>

## Problemi comuni

<details>
<summary>Sintomo, causa, rimedio</summary>

| Sintomo | Causa | Rimedio |
|---|---|---|
| `EBADENGINE` durante `npm ci` | Node più vecchio della 22 | Installa Node 22. Con `fnm`: `fnm install 22` e `fnm use 22`, senza cambiare il default |
| Il cursore non si muove | `ydotoold` fermo o nessun permesso su `/dev/uinput` | `systemctl --user status ydotool`, poi controlla la regola udev |
| Il telefono mostra «Riconnessione…» | PC in sospensione o rete diversa | Risveglia il PC; controlla che siano sulla stessa rete |
| Il PC non si risveglia | Wake-on-LAN non attivo | Cavo Ethernet, opzione nel BIOS, `npm run wol:apply` e un'app Wake-on-LAN sul telefono |
| Il QR non compare | C'è già un telefono abbinato | Usa il pulsante QR nella barra della TV |
| Le frecce non seguono bene un sito | Il sito ha una navigazione sua | Attiva *Usa navigazione del sito* nella scheda del sito, oppure usa Mouse |

</details>

## Disinstallazione

<details>
<summary>Come togliere Salotto</summary>

```bash
./install.sh --uninstall
```

Toglie icona, avvio automatico e servizio. I dati restano in `~/.config/salotto/`: cancellali a mano per toglierli del tutto.

</details>

## Altri documenti

[docs/MANUALE.md](docs/MANUALE.md) (Wake-on-LAN, dati, variabili d'ambiente), [docs/SPEC.md](docs/SPEC.md), [docs/ROADMAP.md](docs/ROADMAP.md).

## Roadmap

Windows 11 e macOS: il codice per i due sistemi c'è (`src/platform/`, `install.ps1`, `install-macos.sh`) ma **non è stato provato su macchine vere**, quindi non è dichiarato supportato. Stato e analisi in [docs/MULTIPIATTAFORMA.md](docs/MULTIPIATTAFORMA.md).

## Licenza

MIT. Vedi [LICENSE](LICENSE). Per contribuire: [CONTRIBUTING.md](CONTRIBUTING.md).
