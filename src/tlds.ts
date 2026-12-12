import { mkdir, readFile, rename, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CONFIG_DIR } from "./config.js";
import { safeFetch } from "./net-safe.js";

export const IANA_URL = "https://data.iana.org/TLD/tlds-alpha-by-domain.txt";
export const REFRESH_MS = 30 * 24 * 3600 * 1000;
const MIN_ENTRIES = 500;

/** Elenco di riserva, usato solo se non c'è né cache né rete. */
export const FALLBACK_TLDS = ["com", "net", "org", "io", "to", "cc", "me", "one", "club", "top", "xyz", "it", "so", "tv", "co", "info", "site", "online", "live", "life", "fun", "cam", "app", "dev", "pro", "biz", "us", "uk", "de", "fr", "es", "nl", "eu", "ws", "vip", "lol", "gg", "pw", "icu", "work", "cfd", "sbs", "lat", "bond", "wiki", "digital", "plus", "movie", "film"];

/** Le più comuni per i siti di streaming: provate prima delle altre. */
export const COMMON_TLDS = ["com", "net", "org", "to", "cc", "io", "me", "tv", "it", "one", "club", "top", "xyz", "so", "co", "info", "site", "online", "live", "life", "fun", "cam", "app", "pro", "biz", "us", "ws", "vip", "lol", "gg", "pw", "icu", "work", "cfd", "sbs", "lat", "bond", "wiki", "digital", "plus", "movie", "film", "eu", "de", "fr", "es", "uk"];

export interface ParsedTlds {
  version: string;
  list: string[];
}

/** Valida e legge il file IANA. Ritorna null se non ha l'aspetto giusto. */
export function parseTlds(text: string): ParsedTlds | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0 || !lines[0]!.startsWith("#")) return null;
  const list: string[] = [];
  for (const l of lines.slice(1)) {
    if (!/^[A-Z0-9-]{2,63}$/.test(l)) return null;
    list.push(l.toLowerCase());
  }
  if (list.length < MIN_ENTRIES) return null;
  return { version: lines[0]!, list };
}

/** Ordine di prova: estensioni dello storico, poi le comuni, poi tutte le altre. */
export function orderTlds(all: string[], historyTlds: string[] = []): string[] {
  const set = new Set(all);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of [...historyTlds, ...COMMON_TLDS, ...all]) {
    if (set.has(t) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export class TldStore {
  private list: string[] = FALLBACK_TLDS;
  private version = "";
  readonly file: string;

  constructor(
    file: string = join(CONFIG_DIR, "tlds.txt"),
    private readonly download: () => Promise<string> = async () => {
      const r = await safeFetch(IANA_URL, { timeoutMs: 15000, maxBytes: 2 * 1024 * 1024 });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r.body.toString("utf8");
    },
  ) {
    this.file = file;
  }

  all(): string[] {
    return this.list;
  }

  /** Legge la cache (se valida) e, se manca o ha più di 30 giorni, la aggiorna. Non lancia mai. */
  async init(now = Date.now()): Promise<void> {
    let age = Infinity;
    try {
      const parsed = parseTlds(await readFile(this.file, "utf8"));
      if (parsed) {
        this.list = parsed.list;
        this.version = parsed.version;
        age = now - (await stat(this.file)).mtimeMs;
      }
    } catch {
      /* nessuna cache */
    }
    if (age >= REFRESH_MS) await this.refresh().catch((e: Error) => console.error(`[tlds] aggiornamento non riuscito: ${e.message}`));
  }

  async refresh(): Promise<boolean> {
    const text = await this.download();
    const parsed = parseTlds(text);
    if (!parsed) throw new Error("file IANA non valido, tengo la copia in cache");
    if (parsed.version === this.version) {
      await utimes(this.file, new Date(), new Date()).catch(() => {}); // stessa versione: si ricontrolla fra 30 giorni
      return false;
    }
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, text, "utf8");
    await rename(tmp, this.file);
    this.list = parsed.list;
    this.version = parsed.version;
    return true;
  }
}
