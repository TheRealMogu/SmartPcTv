# Stato dei lavori (ramo v1-2)

Appunti per riprendere il lavoro. Aggiornato il 22 dicembre 2026.

## Fatto

- **Wake-on-LAN rimosso** (`1d48ca4`): codice, script, documenti, mockup. Chiavi vecchie nei file di dati ignorate (`test/legacy-keys.test.ts`).
- **Gara in `test/chrome-real.test.ts`** corretta (`2bd4019`).
- **Zoom vero del browser** (`e634748`): `src/zoom.ts` cambia lo zoom predefinito del profilo dedicato da una scheda di sfondo su `chrome://settings`. `Emulation.setDeviceMetricsOverride` da solo rimpiccioliva la pagina in un angolo, e né le misure lette dalla pagina né `Page.captureScreenshot` lo mostrano.
- **Verifica e ripiego** (`ae3f10e`): dopo ogni cambio, e con una prova all'avvio, si misura la pagina (finestra / larghezza del layout). Se non torna: riga nel log ed emulazione con `scale` e `dontSetVisibleSize`, ricalcolata se la finestra cambia.
- **Zoom dal telefono** (`ae3f10e`): «Aa» sul telecomando con un sito aperto; livelli 90, 100, 110, 125, 150, 175, 200; toccando il numero si torna al livello di partenza; la TV mostra il livello per 1 s.
- **Prova a schermo intero** solo con `SALOTTO_SCHERMO=1` (`test/zoom-schermo.test.ts`).

- **Pagina bianca sull'iPhone** (22 dicembre): la causa era il firewall `ufw` del PC, attivato il 21 dicembre alle 23:21 senza una regola per la porta 3000. Non il pannello «Aa» né la cache. In più, ora la pagina dice «Salotto non risponde» con *Riprova* se stile e script non arrivano, e l'HTML non si conserva (`no-store`).
- **Prova del telecomando in WebKit** con profilo iPhone, server vero e Chrome come TV: `test/iphone-real.test.ts`.

## Da sapere

- Le prove fatte dal PC, anche verso il suo indirizzo di rete, non passano dal firewall: non dimostrano che il telefono arrivi.
- Un livello messo a mano in Chrome (Ctrl+più) vince sullo zoom predefinito per quel sito: Salotto se ne accorge alla prossima apertura o cambio di zoom e usa il ripiego. Se il predefinito diventa uguale a quel livello, Chrome lo cancella.
- `Target.createTarget` con `hidden: true` su `chrome://settings` blocca il collegamento DevTools: non usarlo.
- GNOME nega lo screenshot dello schermo: i pixel veri si leggono con Chrome su Xwayland (`import`).
- La scansione della storia segnala 7 riscontri, tutti valori finti di prova nel ramo locale `v1-1`.

## Prove sul profilo vero (22 dicembre 2026, schermo 2560×1440)

| Sito | 100 / 150 / 200 % | Link interno e Indietro | Riaperto | Login |
|---|---|---|---|---|
| Disney+ | ok | ok (a 150 %) | livello ricordato, anche dopo il riavvio del servizio | resta, anche dopo il riavvio |
| YouTube | ok | ok (a 200 %) | livello ricordato | nessun accesso fatto in questo profilo |
| Prime Video | ok | ok (a 200 %) | livello ricordato | nessun accesso fatto in questo profilo |

`innerWidth` 2560 / 1707 / 1280, nessuna ricarica, avviso del livello visto sulla TV. Il ripiego è servito solo su Disney+ la prima volta, per un 200 % messo a mano in Chrome. I livelli di prova sono stati tolti.

`SALOTTO_SCHERMO=1 npm test`: 304 su 304.

## Resta da fare

- «Aa» e la vibrazione su un iPhone vero (finora tocchi simulati in Chrome).
- Scorrimento orizzontale di pochi pixel in due pagine interne: 8 px su YouTube Premium a 200 %, 10 px su Disney+ «Film» a 150 %. Non si sa se c'è anche senza zoom di Salotto.
