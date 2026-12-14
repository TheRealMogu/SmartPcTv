import { join } from "node:path";
import { CONFIG_DIR } from "./config.js";
import { atomicWrite, readJsonFile, type QuarantineOps } from "./fsutil.js";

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

/** Riga dei tasti rapidi dei siti nella schermata Trackpad. */
export interface QuickKeys {
  enabled: boolean;
  /** Quali siti mostrare; null = tutti. */
  ids: string[] | null;
}

export interface Settings {
  /** 1-10 */
  sensitivity: number;
  background: Background;
  quickKeys: QuickKeys;
}

export const SOLID_TINTS = ["#0B0B0D", "#14161B", "#101A2B", "#1A1226", "#0F1F1A", "#241513"];

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 5,
  background: { kind: "solid", color: "#0B0B0D", blur: 12, dim: 45, minDim: 0, tooBright: false, photoVersion: 0 },
  quickKeys: { enabled: true, ids: null },
};

export function normalizeQuickKeys(raw: unknown, base: QuickKeys = DEFAULT_SETTINGS.quickKeys): QuickKeys {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const ids = o.ids === null ? null : Array.isArray(o.ids) ? [...new Set(o.ids.filter((x): x is string => typeof x === "string" && x.length <= 64))].slice(0, 100) : base.ids;
  return { enabled: typeof o.enabled === "boolean" ? o.enabled : base.enabled, ids };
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
      quickKeys: normalizeQuickKeys(raw.quickKeys),
    };
  }

  get(): Settings {
    return structuredClone(this.data);
  }

  async update(patch: { sensitivity?: unknown; background?: unknown; quickKeys?: unknown }): Promise<Settings> {
    const next = this.get();
    if (patch.sensitivity !== undefined) next.sensitivity = clamp(patch.sensitivity, 1, 10, next.sensitivity);
    if (patch.background !== undefined) next.background = normalizeBackground(patch.background, next.background);
    if (patch.quickKeys !== undefined) next.quickKeys = normalizeQuickKeys(patch.quickKeys, next.quickKeys);
    this.data = next;
    if (this.unsaved) {
      console.error("[settings] settings.json non riscritto: era rovinato e la copia non è riuscita");
      return this.get();
    }
    await atomicWrite(this.file, JSON.stringify(next, null, 2) + "\n", 0o600);
    return this.get();
  }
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
