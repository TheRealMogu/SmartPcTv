import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CONFIG_DIR } from "./config.js";

async function atomicWrite(file: string, data: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, { encoding: "utf8", mode });
  await rename(tmp, file);
}

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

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

export interface Settings {
  /** 1-10 */
  sensitivity: number;
  /** Il primo telefono si è già collegato: la TV non mostra più il QR da sola. */
  paired: boolean;
  background: Background;
}

export const SOLID_TINTS = ["#0B0B0D", "#14161B", "#101A2B", "#1A1226", "#0F1F1A", "#241513"];

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 5,
  paired: false,
  background: { kind: "solid", color: "#0B0B0D", blur: 12, dim: 45, minDim: 0, tooBright: false, photoVersion: 0 },
};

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
  constructor(private readonly file: string = join(CONFIG_DIR, "settings.json")) {}

  async load(): Promise<void> {
    const raw = (await readJson(this.file)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") return;
    this.data = {
      sensitivity: clamp(raw.sensitivity, 1, 10, DEFAULT_SETTINGS.sensitivity),
      paired: raw.paired === true,
      background: normalizeBackground(raw.background),
    };
  }

  get(): Settings {
    return structuredClone(this.data);
  }

  async update(patch: { sensitivity?: unknown; paired?: unknown; background?: unknown }): Promise<Settings> {
    const next = this.get();
    if (patch.sensitivity !== undefined) next.sensitivity = clamp(patch.sensitivity, 1, 10, next.sensitivity);
    if (patch.paired === true) next.paired = true;
    if (patch.background !== undefined) next.background = normalizeBackground(patch.background, next.background);
    this.data = next;
    await atomicWrite(this.file, JSON.stringify(next, null, 2) + "\n");
    return this.get();
  }
}

// ---------------------------------------------------------------------- token

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // senza 0 O 1 I: si legge e si digita senza errori
const CODE_LEN = 20;

export function newCode(): string {
  const bytes = randomBytes(CODE_LEN);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]; // 256 % 32 == 0: nessun bias
  return out;
}

export function normalizeCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** "ABCD-EFGH-…" per mostrarlo e digitarlo. */
export function prettyCode(code: string): string {
  return code.match(/.{1,4}/g)!.join("-");
}

const digest = (s: string) => createHash("sha256").update(s).digest();

export class AuthStore {
  private code = "";
  constructor(private readonly file: string = join(CONFIG_DIR, "auth.json")) {}

  async load(): Promise<void> {
    const raw = (await readJson(this.file)) as { code?: unknown } | null;
    if (raw && typeof raw.code === "string" && normalizeCode(raw.code).length === CODE_LEN) {
      this.code = normalizeCode(raw.code);
      return;
    }
    await this.regenerate();
  }

  /** Nuovo codice: i telefoni collegati con il vecchio smettono di funzionare. */
  async regenerate(): Promise<string> {
    this.code = newCode();
    await atomicWrite(this.file, JSON.stringify({ code: this.code }) + "\n", 0o600);
    return this.code;
  }

  current(): string {
    return this.code;
  }

  verify(candidate: unknown): boolean {
    if (typeof candidate !== "string" || candidate.length > 64) return false;
    return timingSafeEqual(digest(normalizeCode(candidate)), digest(this.code));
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
