import { join } from "node:path";
import { CONFIG_DIR } from "./config.js";
import { atomicWrite, readJsonFile, type QuarantineOps } from "./fsutil.js";
import { isZoomKey, MAX_SITE_ZOOMS, normalizeZoom, START_ZOOM, ZOOMS } from "./zoomlevels.js";

// ---------------------------------------------------------------- impostazioni

export interface Background {
  kind: "solid" | "photo";
  color: string;
  /** px, 0-40 */
  blur: number;
  /** %, 0-80 */
  dim: number;
  /** Oscuramento minimo per il contrasto 4.5:1, calcolato dal telefono sulla foto. */
  minDim: number;
  /** Foto troppo chiara: neanche l'oscuramento massimo basta. */
  tooBright: boolean;
  /** Cambia a ogni foto nuova, per rompere la cache. */
  photoVersion: number;
}

/** Zoom delle pagine: livello di partenza per tutti i siti e livello scelto per dominio. */
export interface ZoomSettings {
  /** Percentuale, uno dei valori di ZOOMS. */
  start: number;
  /** Dominio (senza www.) → percentuale. Solo i domini con un livello diverso da quello di partenza. */
  sites: Record<string, number>;
}

export interface Settings {
  /** 1-10 */
  sensitivity: number;
  background: Background;
  zoom: ZoomSettings;
}

export const SOLID_TINTS = ["#0B0B0D", "#14161B", "#101A2B", "#1A1226", "#0F1F1A", "#241513"];

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 5,
  background: { kind: "solid", color: "#0B0B0D", blur: 12, dim: 45, minDim: 0, tooBright: false, photoVersion: 0 },
  zoom: { start: START_ZOOM, sites: {} },
};

const isZoom = (v: unknown): v is number => typeof v === "number" && (ZOOMS as readonly number[]).includes(v);

export function normalizeZoomSettings(raw: unknown): ZoomSettings {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const start = isZoom(o.start) ? o.start : START_ZOOM;
  const sites: Record<string, number> = {}; // le chiavi non possono essere "__proto__" (isZoomKey)
  const src = typeof o.sites === "object" && o.sites !== null && !Array.isArray(o.sites) ? (o.sites as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(src).slice(0, MAX_SITE_ZOOMS)) if (isZoomKey(k) && isZoom(v) && v !== start) sites[k] = v;
  return { start, sites };
}

const clamp = (n: unknown, lo: number, hi: number, def: number): number =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : def;

export function normalizeBackground(raw: unknown, base: Background = DEFAULT_SETTINGS.background): Background {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const kind = o.kind === "photo" || o.kind === "solid" ? o.kind : base.kind;
  const color = typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color.toUpperCase() : base.color;
  const minDim = clamp(o.minDim, 0, 80, base.minDim);
  // Il server non accetta un oscuramento sotto il minimo calcolato per la foto.
  const dim = Math.max(clamp(o.dim, 0, 80, base.dim), kind === "photo" ? minDim : 0);
  return {
    kind,
    color,
    blur: clamp(o.blur, 0, 40, base.blur),
    dim,
    minDim,
    tooBright: typeof o.tooBright === "boolean" ? o.tooBright : base.tooBright,
    photoVersion: clamp(o.photoVersion, 0, Number.MAX_SAFE_INTEGER, base.photoVersion),
  };
}

export class SettingsStore {
  private data: Settings = structuredClone(DEFAULT_SETTINGS);
  /** Vero se il file era rovinato e la copia non è riuscita: non lo si riscrive. */
  unsaved = false;
  constructor(private readonly file: string = join(CONFIG_DIR, "settings.json"), private readonly qops?: QuarantineOps) {}

  private legacyPaired_ = false;

  /** Versione precedente: "un telefono si era già collegato" (serve solo alla migrazione dei dispositivi). */
  legacyPaired(): boolean {
    return this.legacyPaired_;
  }

  async load(): Promise<void> {
    const r = await readJsonFile(this.file, "settings", this.qops);
    if (r.state === "corrupt" && r.kept === null) this.unsaved = true;
    if (r.state !== "ok") return; // assente o rovinato (copia già fatta): valori predefiniti
    const raw = r.value as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    this.legacyPaired_ = raw.paired === true;
    this.data = {
      sensitivity: clamp(raw.sensitivity, 1, 10, DEFAULT_SETTINGS.sensitivity),
      background: normalizeBackground(raw.background),
      zoom: normalizeZoomSettings(raw.zoom),
    };
  }

  get(): Settings {
    return structuredClone(this.data);
  }

  async update(patch: { sensitivity?: unknown; background?: unknown }): Promise<Settings> {
    const next = this.get();
    if (patch.sensitivity !== undefined) next.sensitivity = clamp(patch.sensitivity, 1, 10, next.sensitivity);
    if (patch.background !== undefined) next.background = normalizeBackground(patch.background, next.background);
    this.data = next;
    return this.save();
  }

  private async save(): Promise<Settings> {
    if (this.unsaved) {
      console.error("[settings] settings.json non riscritto: era rovinato e la copia non è riuscita");
      return this.get();
    }
    await atomicWrite(this.file, JSON.stringify(this.data, null, 2) + "\n", 0o600);
    return this.get();
  }

  /** Zoom per il dominio (chiave di `zoomKey`): quello scelto, altrimenti il livello di partenza. */
  zoomFor(key: string | null): number {
    const z = this.data.zoom;
    return key && Object.hasOwn(z.sites, key) ? z.sites[key]! : z.start;
  }

  /** Ricorda lo zoom di un dominio. Uguale al livello di partenza = nessun valore proprio. */
  async setSiteZoom(key: string, percent: number): Promise<void> {
    if (!isZoomKey(key)) return;
    const z = this.data.zoom;
    const p = normalizeZoom(percent);
    if (p === z.start) {
      if (!Object.hasOwn(z.sites, key)) return;
      delete z.sites[key];
    } else {
      if (z.sites[key] === p) return;
      if (!Object.hasOwn(z.sites, key) && Object.keys(z.sites).length >= MAX_SITE_ZOOMS) return;
      z.sites[key] = p;
    }
    await this.save();
  }

  /** Livello di partenza per tutti i siti. I domini con un livello proprio restano com'erano. */
  async setStartZoom(percent: unknown): Promise<Settings> {
    if (!isZoom(percent)) return this.get();
    this.data.zoom = normalizeZoomSettings({ ...this.data.zoom, start: percent });
    return this.save();
  }

  /** Dimentica gli zoom di tutti i domini: tornano al livello di partenza. */
  async resetSiteZooms(): Promise<Settings> {
    this.data.zoom.sites = {};
    return this.save();
  }
}

/**
 * Versione precedente: lo zoom stava nella scheda del sito. Si sposta una volta sul dominio del sito
 * (se il dominio non ha già un suo livello) e si toglie dalla scheda, così "Azzera" non viene disfatto al riavvio.
 */
export async function migrateSiteZooms(
  sites: { list(): Array<{ id: string; url: string; lastGoodUrl?: string; zoom?: number }>; update(id: string, patch: { zoom?: undefined }): Promise<unknown> },
  settings: SettingsStore,
  keyOf: (url: string) => string | null,
): Promise<number> {
  if (settings.unsaved) return 0; // settings.json non si può scrivere: lo zoom resta nella scheda
  let n = 0;
  for (const s of sites.list()) {
    if (s.zoom === undefined) continue;
    const key = keyOf(s.lastGoodUrl ?? s.url);
    if (key && !Object.hasOwn(settings.get().zoom.sites, key)) await settings.setSiteZoom(key, s.zoom);
    await sites.update(s.id, { zoom: undefined });
    n++;
  }
  return n;
}

/** Dopo troppi codici sbagliati da uno stesso indirizzo si aspetta un po'. */
export class FailureLimiter {
  private fails = new Map<string, { n: number; first: number; blockedUntil: number }>();
  constructor(private readonly max = 8, private readonly windowMs = 60_000) {}

  blocked(key: string, now = Date.now()): boolean {
    const f = this.fails.get(key);
    return !!f && f.blockedUntil > now;
  }

  fail(key: string, now = Date.now()): void {
    const f = this.fails.get(key);
    if (!f || now - f.first > this.windowMs) {
      this.fails.set(key, { n: 1, first: now, blockedUntil: 0 });
      return;
    }
    f.n++;
    if (f.n >= this.max) f.blockedUntil = now + this.windowMs;
  }

  ok(key: string): void {
    this.fails.delete(key);
  }
}
