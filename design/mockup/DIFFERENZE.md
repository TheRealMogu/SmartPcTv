# Differenze tra mockup e implementazione (v1-2)

I mockup `.dc.html` restano il riferimento. Dove l'implementazione si discosta:

| Mockup | Differenza | Motivo |
|---|---|---|
| `Remoto.dc.html` | Nella riga di stato ci sono anche il pulsante impostazioni e, con un sito aperto, la pillola dello zoom (− 100% +) | Zoom per sito e accesso alle impostazioni esistevano già e servono |
| `Remoto.dc.html` | La barra di avanzamento si può toccare per saltare a un punto | Comodo, costa nulla |
| `Remoto.dc.html` | «Riprendi» invia OK alla pagina; «Cancella» invia tanti Backspace quanti sono i caratteri scritti da qui | Non esiste un modo affidabile di sapere cosa ci sia già nel campo della pagina |
| `Remoto.dc.html` | Le scorciatoie ±10 s e volume da scatto sono attive in Media; in Frecce lo scatto sposta di un passo | Come da specifica |
| `TVImpostazioni.dc.html` | Nell'intestazione c'è il pulsante «Modo compatto / Modo TV»; il pulsante «Aggiungi sito» è in cima all'elenco, non in fondo | Il modo compatto è richiesto; in cima si raggiunge con una sola freccia |
| `TVSistema.dc.html` | «Aggiornamenti» mostra la versione e dice che Salotto non cerca aggiornamenti da solo | Salotto non contatta Internet (regola «solo locale») |
| `TVSistema.dc.html` | «Uscita audio» elenca le uscite reali in una sezione Audio, con il volume | Serve per sceglierne una |

Le immagini in `docs/img/` per `home-tv`, `impostazioni-tv` e `impostazioni-sistema` sono generate dai mockup (con nomi dei siti sostituiti da nomi generici). `telecomando.png` è generato dall'implementazione, perché `Remoto.dc.html` è un prototipo che richiede il runtime dell'editor di design e non si può esportare da solo.
