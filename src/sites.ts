import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { CONFIG_DIR, SITES_FILE } from "./config.js";

export interface Site {
  id: string;
  name: string;
  url: string;
  iconPath: string | null;
  order: number;
  /** Colore opaco scuro del monogramma, quando manca l'icona. */
  color?: string;
  // Dominio dinamico (vedi SPEC 5.6)
  dynamic?: boolean;
  lastGoodUrl?: string;
  history?: HistoryEntry[];
  fallbackUrls?: string[];
  referencePages?: string[];
  domainPattern?: string;
  signature?: string;
  lastResolvedAt?: string;
  /** Frecce: usa la navigazione del sito (tasti freccia veri) invece del focus visivo di Salotto. */
  useSiteNav?: boolean;
  /** Zoom della pagina in percentuale (100-200); assente = 100. */
  zoom?: number;
}

export interface HistoryEntry {
  url: string;
  successes: number;
  lastSuccessAt: string;
}

export const HISTORY_CAP = 20;

/** Aggiunge http(s):// se manca e controlla che sia un indirizzo web. Ritorna null se non lo è. */
export function normalizeUrl(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let t = input.trim();
  if (!t || /\s/.test(t)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return u.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/** Vista pubblica per la home: aggiunge dominio e sigla. */
export interface SiteView {
  id: string;
  name: string;
  domain: string;
  monogram: string;
  color: string;
  iconUrl: string | null;
}

const SEED: Array<Pick<Site, "name" | "url" | "color">> = [
  { name: "Disney+", url: "https://www.disneyplus.com", color: "#14316F" },
  { name: "Netflix", url: "https://www.netflix.com", color: "#4A1621" },
  { name: "Prime Video", url: "https://www.primevideo.com", color: "#0B3F4A" },
  { name: "YouTube", url: "https://www.youtube.com", color: "#2E3440" },
  { name: "RaiPlay", url: "https://www.raiplay.it", color: "#3B2257" },
  { name: "Infinity+", url: "https://www.mediasetinfinity.it", color: "#3A3F1D" },
  { name: "Paramount+", url: "https://www.paramountplus.com", color: "#4A2F17" },
  { name: "Crunchyroll", url: "https://www.crunchyroll.com", color: "#14402B" },
  { name: "Twitch", url: "https://www.twitch.tv", color: "#2A3A55" },
];

const FALLBACK_COLORS = ["#14316F", "#4A1621", "#0B3F4A", "#2E3440", "#3B2257", "#3A3F1D", "#4A2F17", "#14402B", "#2A3A55"];

export const FALLBACK_PALETTE = FALLBACK_COLORS;

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function monogramOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? [...words[0]!].slice(0, 1) : words.slice(0, 2).map((w) => [...w][0]!);
  let out = letters.join("").toUpperCase();
  // Mantiene il "+" finale (Disney+ -> D+), come nel mockup.
  if (words.length === 1 && name.trim().endsWith("+")) out += "+";
  return out;
}

export function toView(s: Site, index: number): SiteView {
  return {
    id: s.id,
    name: s.name,
    domain: domainOf(s.url),
    monogram: monogramOf(s.name),
    color: s.color ?? FALLBACK_COLORS[index % FALLBACK_COLORS.length]!,
    iconUrl: s.iconPath ? `/api/icon/${s.id}?v=${encodeURIComponent(s.iconPath)}` : null,
  };
}

function isSite(x: unknown): x is Site {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.name === "string" && typeof o.url === "string" && typeof o.order === "number";
}

async function atomicWrite(file: string, data: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, "utf8");
  await rename(tmp, file);
}

export class SiteStore {
  private sites: Site[] = [];

  constructor(private readonly file: string = SITES_FILE) {}

  /** Legge il file; se manca lo crea con i siti di prova. */
  async load(): Promise<void> {
    let raw: string | null = null;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (raw === null) {
      await mkdir(CONFIG_DIR, { recursive: true });
      this.sites = SEED.map((s, i) => ({ id: randomUUID(), iconPath: null, order: i, ...s }));
      await this.save();
      return;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every(isSite)) {
      throw new Error(`${this.file}: formato non valido (atteso un elenco di siti)`);
    }
    this.sites = parsed;
  }

  async save(): Promise<void> {
    await atomicWrite(this.file, JSON.stringify(this.sites, null, 2) + "\n");
  }

  list(): Site[] {
    return [...this.sites].sort((a, b) => a.order - b.order);
  }

  get(id: string): Site | undefined {
    return this.sites.find((s) => s.id === id);
  }

  views(): SiteView[] {
    return this.list().map(toView);
  }

  /** Nuovo sito in fondo all'elenco. */
  async add(input: Pick<Site, "name" | "url"> & Partial<Site>): Promise<Site> {
    const order = this.sites.reduce((m, x) => Math.max(m, x.order), -1) + 1;
    const site: Site = {
      iconPath: null,
      color: FALLBACK_COLORS[this.sites.length % FALLBACK_COLORS.length],
      ...input,
      id: randomUUID(),
      order,
    };
    this.sites.push(site);
    await this.save();
    return site;
  }

  async update(id: string, patch: Partial<Omit<Site, "id">>): Promise<Site | undefined> {
    const s = this.get(id);
    if (!s) return undefined;
    Object.assign(s, patch);
    for (const k of Object.keys(s) as Array<keyof Site>) if (s[k] === undefined) delete s[k];
    await this.save();
    return s;
  }

  async remove(id: string): Promise<Site | undefined> {
    const s = this.get(id);
    if (!s) return undefined;
    this.sites = this.sites.filter((x) => x.id !== id);
    this.sites.sort((a, b) => a.order - b.order).forEach((x, i) => (x.order = i));
    await this.save();
    return s;
  }

  /** Nuovo ordine dall'elenco di id. Gli id mancanti vanno in fondo, quelli sconosciuti si ignorano. */
  async reorder(ids: string[]): Promise<void> {
    const rank = new Map(ids.map((id, i) => [id, i]));
    const rest = this.list().filter((s) => !rank.has(s.id));
    const first = ids.map((id) => this.get(id)).filter((s): s is Site => !!s);
    [...first, ...rest].forEach((s, i) => (s.order = i));
    await this.save();
  }

  /** Un indirizzo ha funzionato: +1 nello storico, data aggiornata, ricordato come ultimo valido. */
  async recordSuccess(id: string, url: string, now = new Date()): Promise<void> {
    const s = this.get(id);
    if (!s) return;
    const history = s.history ?? [];
    const e = history.find((h) => h.url === url);
    if (e) {
      e.successes++;
      e.lastSuccessAt = now.toISOString();
    } else history.push({ url, successes: 1, lastSuccessAt: now.toISOString() });
    // Tetto: si scartano per prime le voci con meno successi e più vecchie.
    history.sort((a, b) => b.successes - a.successes || b.lastSuccessAt.localeCompare(a.lastSuccessAt));
    s.history = history.slice(0, HISTORY_CAP);
    s.lastGoodUrl = url;
    s.lastResolvedAt = now.toISOString();
    await this.save();
  }

  async clearHistory(id: string): Promise<void> {
    const s = this.get(id);
    if (!s) return;
    delete s.history;
    await this.save();
  }
}
