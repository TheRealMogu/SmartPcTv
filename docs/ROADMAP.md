# Idee per dopo la v1

Non sono promesse: sono le cose che hanno più senso dopo che la v1 è in uso quotidiano.

## Dal telefono

- **Telecomando a frecce.** Una croce direzionale con OK e Indietro per i siti che si usano meglio con le frecce (player video, menu). Le frecce e Invio sono già tasti speciali del server (`key`): manca solo la schermata.
- **Scorciatoie per i player.** Spazio, schermo intero, avanti/indietro di 10 secondi, sottotitoli, per i siti più usati.
- **Più telefoni, con nome.** Un codice per telefono, revocabile da solo, invece di un unico codice.
- **Cronologia e ultimo sito.** Ricordare l'ultimo sito aperto e proporlo in cima alla home.
- **Appunti.** Incollare sul PC un testo copiato sul telefono (indirizzi, codici).

## Accensione e rete

- **Wake-on-LAN da un dispositivo sempre acceso.** Un Raspberry Pi o il router che invia il pacchetto magico e offre una paginetta raggiungibile dall'iPhone, così il PC si accende senza app dedicate.
- **HTTPS in rete locale.** Un certificato locale fidato (per esempio con `mkcert`) per avere Wake Lock vero sull'iPhone e togliere il ripiego.
- **Rilevare il cambio di rete.** Aggiornare da soli QR e indirizzo se il router cambia l'IP (oggi si controlla ogni 30 secondi).

## Home e sfondo

- **Video come sfondo.** Un breve video in ciclo, sfocato e oscurato come le foto, con lo stesso minimo di contrasto.
- **Overlay Home sulle pagine di errore di Chrome.** Oggi la pillola Home/Indietro non compare sulle pagine di errore (sito irraggiungibile) perché lo script non gira: servirebbe un'estensione minima nel profilo dedicato o una pagina di errore propria.
- **Icone dei siti ad alta risoluzione.** Oggi si usa l'icona dichiarata dal sito (apple-touch-icon o favicon): leggere anche il manifest dei siti e scegliere la più grande, con ritaglio e sfondo coerenti con il tema.
- **Gruppi e righe.** Raggruppare i siti (film, musica, giochi) e righe di scorrimento quando sono più di due file.
- **Tema chiaro** e accento personalizzabile (oggi #0071E3 fisso).

## Sistema

- **Versione per Windows e Mac.** Il server e le app sono già portabili; vanno sostituiti i pezzi di sistema: input (ydotool → SendInput su Windows, CGEvent su Mac), volume, sospensione e spegnimento, icona di avvio e avvio automatico, cursore grande.
- **Aggiornamento automatico dei siti dinamici.** Controllare in background (non solo al clic) i siti dinamici più usati e avvisare quando cambiano indirizzo.
- **Backup e ripristino.** Esportare siti, sfondo e impostazioni in un file e reimportarli su un'altra macchina.
- **Pagina di diagnosi.** Una schermata che controlla ydotool, `/dev/uinput`, Chrome, rete e Wake-on-LAN e dice cosa manca.
- **Voce e ricerca.** Dettare il testo dal telefono verso la pagina (la tastiera di iOS ha già il microfono) e una ricerca unica tra i siti.
