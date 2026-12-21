import type { SiteStore } from "./sites.js";
import type { SettingsStore } from "./settings.js";
import type { DeviceStore, PairingSessions } from "./devices.js";
import type { LanInfo } from "./network.js";
import type { Outcome } from "./resolver.js";
import type { Site } from "./sites.js";

/** Messaggio verso i client WebSocket. */
export type Outgoing = Record<string, unknown> & { type: string };

/** Cosa serve alle rotte e ai comandi: tutto in un posto, facile da sostituire nei test. */
export interface Context {
  store: SiteStore;
  settings: SettingsStore;
  devices: DeviceStore;
  pairings: PairingSessions;
  /** Interfaccia di rete attuale (cambia se il router assegna un altro IP). */
  lan: () => LanInfo | null;
  port: number;
  /** Invia a tutti i client (TV e telefoni) o solo a quelli che passano il filtro. */
  broadcast: (msg: Outgoing, to?: "tv" | "phones") => void;
  /** Rimanda a tutti lo stato (siti, sfondo, impostazioni, telefono collegato). */
  pushState: () => void;
  /** Chiude i collegamenti di un dispositivo (rimosso dall'elenco). */
  kickDevice: (id: string) => void;
  /** Quali dispositivi hanno un collegamento aperto adesso. */
  isOnline: (id: string) => boolean;
  /** Cartella delle icone dei siti. */
  iconDir?: string;
  /** Cerca l'indirizzo giusto di un sito a dominio dinamico ("Cerca ora"). */
  resolve: (site: Site) => Promise<Outcome>;
  /** La scheda è tornata alla home (frecce e zoom non riguardano più nessun sito). */
  leaveSite: () => void;
  /** Il sito aperto adesso dalla home, se c'è. */
  currentSite: () => Site | undefined;
  /** Riapplica lo zoom della pagina aperta (livello di partenza o zoom per dominio cambiati). */
  refreshZoom: () => Promise<void>;
  /** La scheda della TV è su un'altra pagina: le si dà lo zoom del suo dominio. */
  pageChanged: (url: string, fresh: boolean) => Promise<void>;
  /** Dimentica l'indirizzo in cache di un sito. */
  forget: (id: string) => void;
  /** Errore di Chrome da mostrare sulla TV (null = nessuno). */
  setChromeError: (message: string | null) => void;
  /** Esce dall'applicazione: ferma server e Chrome dedicato. */
  quit: () => Promise<void>;
}
