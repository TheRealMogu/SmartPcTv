// La porta DevTools di Chrome non è fissa: Chrome parte con --remote-debugging-port=0 (porta libera scelta
// dal sistema) e la scrive in DevToolsActivePort nel profilo dedicato. Qui, in un posto solo, si tiene
// la porta scoperta dopo aver verificato che quel Chrome è il nostro (vedi chrome.ts, verifyBrowser).
import { DEBUG_HOST } from "./config.js";

/** La porta scoperta (null = nessun Chrome nostro ancora trovato). */
export interface PortState {
  port: number | null;
}

/** Stato del programma vero. Le prove ne creano di propri. */
export const debugState: PortState = { port: null };

/** Indirizzo HTTP di DevTools sulla porta scoperta. Senza porta scoperta: errore, mai un valore inventato. */
export function debugBase(state: PortState = debugState): string {
  if (state.port === null) throw new Error("nessun Chrome di Salotto verificato: porta DevTools sconosciuta");
  return `http://${DEBUG_HOST}:${state.port}`;
}
