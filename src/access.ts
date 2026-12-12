import { isLoopbackAddr } from "./network.js";

export interface RequestFacts {
  remoteAddress?: string;
  host?: string;
  origin?: string;
  /** Intestazione Sec-Fetch-Site, se il browser la manda. */
  fetchSite?: string;
}

/**
 * Abbinamento automatico di "Questo PC" (TV e impostazioni sul PC), senza QR.
 * Vale solo se TUTTE queste condizioni sono vere:
 *  - la connessione arriva da loopback (127.0.0.1 o ::1), non dall'IP di rete locale;
 *  - Host è esattamente 127.0.0.1:<porta> o localhost:<porta> (DNS rebinding: un nome
 *    estraneo che punta a 127.0.0.1 ha un altro Host);
 *  - Origin manca (script, navigazione diretta) oppure è esattamente l'origine di questo server (127.0.0.1 o localhost, stessa porta)
 *    (una pagina di un altro sito ne ha una diversa);
 *  - se il browser dichiara Sec-Fetch-Site, è la stessa origine o una richiesta diretta.
 * Qualsiasi altra combinazione passa dal QR.
 */
export function localPairAllowed(f: RequestFacts, port: number): boolean {
  if (!isLoopbackAddr(f.remoteAddress)) return false;
  const host = f.host ?? "";
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false;
  if (f.origin !== undefined && f.origin !== `http://127.0.0.1:${port}` && f.origin !== `http://localhost:${port}`) return false;
  if (f.fetchSite !== undefined && f.fetchSite !== "same-origin" && f.fetchSite !== "none") return false;
  return true;
}
