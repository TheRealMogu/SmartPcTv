import type { SiteStore } from "./sites.js";
import type { SettingsStore, AuthStore } from "./settings.js";
import type { LanInfo } from "./network.js";
import type { Resolved } from "./resolver.js";
import type { Site } from "./sites.js";

/** Messaggio verso i client WebSocket. */
export type Outgoing = Record<string, unknown> & { type: string };

/** Cosa serve alle rotte e ai comandi: tutto in un posto, facile da sostituire nei test. */
export interface Context {
  store: SiteStore;
  settings: SettingsStore;
  auth: AuthStore;
  /** Interfaccia di rete attuale (cambia se il router assegna un altro IP). */
  lan: () => LanInfo | null;
  port: number;
  /** Invia a tutti i client (TV e telefoni) o solo a quelli che passano il filtro. */
  broadcast: (msg: Outgoing, to?: "tv" | "phones") => void;
  /** Rimanda a tutti lo stato (siti, sfondo, impostazioni, telefono collegato). */
  pushState: () => void;
  /** Chiude i telefoni collegati (codice rigenerato). */
  kickPhones: () => void;
  /** Cartella delle icone dei siti. */
  iconDir?: string;
  /** Cerca l'indirizzo giusto di un sito a dominio dinamico ("Cerca ora"). */
  resolve: (site: Site) => Promise<Resolved | null>;
  /** Dimentica l'indirizzo in cache di un sito. */
  forget: (id: string) => void;
  /** Esce dall'applicazione: ferma server e Chrome dedicato. */
  quit: () => Promise<void>;
}
