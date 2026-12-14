import { randomUUID } from "node:crypto";
import { SITES_FILE } from "./config.js";
import { atomicWrite, keepCopy, readJsonFile, type QuarantineOps } from "./fsutil.js";
import { normalizeZoom } from "./zoomlevels.js";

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

export const MAX_URL = 2048;

/** Indirizzo apribile: solo http/https, senza credenziali, di lunghezza ragionevole. Chi lo chiama ha già un URL assoluto. */
export function isWebUrl(input: unknown): input is string {
  if (typeof input !== "string" || input.length > MAX_URL || /[\s\u0000-\u001f]/.test(input)) return false;
  try {
    const u = new URL(input);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/** Aggiunge http(s):// se manca e controlla che sia un indirizzo web. Ritorna null se non lo è. */
export function normalizeUrl(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let t = input.trim();
  if (!t || t.length > MAX_URL || /\s/.test(t)) return null;
  // Con uno schema esplicito deve essere http(s)://; "javascript:", "data:", "file:", "chrome:" ecc. non passano mai.
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^https?:\/\//i.test(t)) {
    // "sito.it:8080" è host:porta, non uno schema: ammesso solo se dopo i due punti ci sono cifre
    if (!/^[a-z0-9.-]+:\d+(\/|$)/i.test(t)) return null;
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password) return null;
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

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);
const urls = (v: unknown, max: number): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = v.map(normalizeUrl).filter((u): u is string => !!u).slice(0, max);
  return out.length ? out : undefined;
};

/**
 * Controlla una voce letta da sites.json: tipi, lunghezze, indirizzi web validi.
 * Una voce senza id, nome o indirizzo valido si scarta; i campi opzionali sbagliati si ignorano.
 */
export function sanitizeSite(x: unknown): Site | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const id = typeof o.id === "string" && /^[\w-]{1,64}$/.test(o.id) ? o.id : null;
  const name = str(o.name, 40)?.trim();
  const url = normalizeUrl(o.url);
  if (!id || !name || !url || typeof o.order !== "number" || !Number.isFinite(o.order)) return null;
  const site: Site = {
    id,
    name,
    url,
    iconPath: typeof o.iconPath === "string" && /^[\w-]+\.(png|jpg|gif|webp|ico)$/.test(o.iconPath) ? o.iconPath : null,
    order: o.order,
  };
  if (typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color)) site.color = o.color;
  if (o.dynamic === true) site.dynamic = true;
  if (o.useSiteNav === true) site.useSiteNav = true;
  const zoom = normalizeZoom(o.zoom);
  if (zoom !== 100) site.zoom = zoom;
  const good = normalizeUrl(o.lastGoodUrl);
  if (good) site.lastGoodUrl = good;
  if (Array.isArray(o.history)) {
    const h = o.history
      .map((e): HistoryEntry | null => {
        const r = (e ?? {}) as Record<string, unknown>;
        const u = normalizeUrl(r.url);
        return u && typeof r.successes === "number" && Number.isFinite(r.successes) && typeof r.lastSuccessAt === "string" ? { url: u, successes: r.successes, lastSuccessAt: r.lastSuccessAt.slice(0, 40) } : null;
      })
      .filter((e): e is HistoryEntry => !!e)
      .slice(0, HISTORY_CAP);
    if (h.length) site.history = h;
  }
  const fb = urls(o.fallbackUrls, 20);
  if (fb) site.fallbackUrls = fb;
  const rp = urls(o.referencePages, 20);
  if (rp) site.referencePages = rp;
  const pat = str(o.domainPattern, 200);
  if (pat) {
    try {
      new RegExp(pat);
      site.domainPattern = pat;
    } catch {
      /* schema non valido: si ignora */
    }
  }
  const sig = str(o.signature, 200);
  if (sig) site.signature = sig;
  const when = str(o.lastResolvedAt, 40);
  if (when) site.lastResolvedAt = when;
  return site;
}

export class SiteStore {
  private sites: Site[] = [];

  /** Vero se il file era rovinato e la copia non è riuscita: non lo si riscrive (resta com'è sul disco). */
  unsaved = false;

  constructor(private readonly file: string = SITES_FILE, private readonly qops?: QuarantineOps) {}

  /** Legge il file; se manca lo crea con i siti di prova. */
  async load(): Promise<void> {
    const r = await readJsonFile(this.file, "sites", this.qops);
    const parsed: unknown = r.state === "ok" ? r.value : null;
    if (r.state === "missing" || r.state === "corrupt" || !Array.isArray(parsed)) {
      if (r.state === "ok") {
        console.error("[sites] formato non valido (atteso un elenco)");
        if ((await keepCopy(this.file, "sites", this.qops)) === null) this.unsaved = true;
      } else if (r.state === "corrupt" && r.kept === null) this.unsaved = true;
      this.sites = SEED.map((s, i) => ({ id: randomUUID(), iconPath: null, order: i, ...s }));
      await this.save();
      return;
    }
    const good = parsed.map(sanitizeSite).filter((x): x is Site => !!x);
    const seen = new Set<string>();
    this.sites = good.filter((x) => !seen.has(x.id) && !!seen.add(x.id));
    if (this.sites.length !== parsed.length) {
      // Voci non valide (file modificato a mano o rovinato): si tiene una copia e si va avanti con le altre.
      console.error(`[sites] ${parsed.length - this.sites.length} voci non valide ignorate`);
      if ((await keepCopy(this.file, "sites", this.qops)) === null) this.unsaved = true;
    }
  }

  async save(): Promise<void> {
    if (this.unsaved) {
      console.error("[sites] sites.json non riscritto: era rovinato e la copia non è riuscita");
      return;
    }
    await atomicWrite(this.file, JSON.stringify(this.sites, null, 2) + "\n", 0o600);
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
