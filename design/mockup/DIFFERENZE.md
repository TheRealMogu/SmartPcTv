# Differenze tra mockup e implementazione (v1-2)

I mockup `.dc.html` restano il riferimento. Dove l'implementazione si discosta:

| Mockup | Differenza | Motivo |
|---|---|---|
| `Remoto.dc.html` | Nel video lo spostamento lo decide il player (la freccia è il tasto vero): il prototipo simula 10 s | Come da specifica |
| `Remoto.dc.html` | Il volume compare in un avviso sul telefono, non sulla TV | Esisteva già, e sulla TV coprirebbe il video |
| `Trackpad.dc.html`, `Tastiera.dc.html` | Superati: il telecomando è una schermata sola e la tastiera è un foglio dal basso, come in `Remoto.dc.html` | Telecomando semplice |
| `TVImpostazioni.dc.html` | Nell'intestazione c'è il pulsante «Modo compatto / Modo TV»; il pulsante «Aggiungi sito» è in cima all'elenco, non in fondo | Il modo compatto è richiesto; in cima si raggiunge con una sola freccia |
| `TVSistema.dc.html` | «Aggiornamenti» mostra la versione, non «aggiornato»: la ricerca parte solo aprendo la voce. La finestra che si apre (titoli delle modifiche, sei passi, Annulla e Aggiorna) non ha un mockup suo | Salotto non contatta `origin` da solo |
| `TVSistema.dc.html` | Sotto il timer ci sono «Zoom di partenza dei siti» (− e +, 100–200 %) e «Azzera lo zoom dei siti» (con conferma) | Richiesti; stanno nella sezione già esistente |
| `Remoto.dc.html` | Il foglio della tastiera, con un sito aperto sulla TV, ha la riga «Zoom» con − e + | Nessun tasto nuovo sempre visibile; i tasti non tolgono il fuoco al campo |
| `Remoto.dc.html` | Con un sito aperto, in alto a destra nella superficie c'è «Aa»: apre un foglio con −, livello (toccato torna al predefinito) e + | Richiesto; sulla home non compare. Un pulsante e non la pressione lunga: in Mouse il dito fermo la farebbe partire per sbaglio, e iOS vibra solo dentro un tocco |
| `TVSistema.dc.html` | «Uscita audio» elenca le uscite reali in una sezione Audio, con il volume | Serve per sceglierne una |

Le immagini in `docs/img/` per `home-tv`, `impostazioni-tv` e `impostazioni-sistema` sono generate dai mockup (con nomi dei siti sostituiti da nomi generici). `telecomando.png` è generato dall'implementazione, perché `Remoto.dc.html` è un prototipo che richiede il runtime dell'editor di design e non si può esportare da solo.
