import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { CONFIG_DIR } from "./config.js";
import { atomicWrite, keepCopy, type QuarantineOps } from "./fsutil.js";

export type DeviceKind = "phone" | "pc";

/** Un dispositivo abbinato. Il token vero lo ha solo il dispositivo: qui c'è la sua impronta SHA-256. */
export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
}

/** Cosa si può mostrare in giro: mai l'impronta. */
export interface DeviceView {
  id: string;
  name: string;
  kind: DeviceKind;
  createdAt: string;
  lastSeenAt: string;
  /** Collegato in questo momento (lo decide il server). */
  online: boolean;
}

export const PC_ID = "pc";
export const PAIRING_TTL_MS = 5 * 60 * 1000;
const TOUCH_EVERY_MS = 60_000;
const MAX_DEVICES = 20;

const sha = (s: string) => createHash("sha256").update(s).digest();
const hashOf = (token: string) => sha(token).toString("hex");
const eq = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** Token di un dispositivo: 32 byte casuali, 43 caratteri URL-safe. */
export const newToken = () => randomBytes(32).toString("base64url");

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // senza 0 O 1 I: si legge e si digita senza errori
const PAIR_LEN = 16;

export function newPairingCode(): string {
  let out = "";
  for (const b of randomBytes(PAIR_LEN)) out += ALPHABET[b % ALPHABET.length]; // 256 % 32 == 0: nessun bias
  return out;
}
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** "ABCD-EFGH-…" per mostrarlo e digitarlo. */
export const prettyCode = (code: string) => code.match(/.{1,4}/g)!.join("-");

/** Nome da mostrare: testo semplice, senza caratteri di controllo, al massimo 40 caratteri. */
export function cleanName(v: unknown, fallback: string): string {
  if (typeof v !== "string") return fallback;
  const t = v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 40);
  return t || fallback;
}

function isDevice(x: unknown): x is Device {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return (
    typeof o.id === "string" && /^[\w-]{1,64}$/.test(o.id) &&
    typeof o.name === "string" && o.name.length <= 80 &&
    (o.kind === "phone" || o.kind === "pc") &&
    typeof o.tokenHash === "string" && /^[0-9a-f]{64}$/.test(o.tokenHash) &&
    typeof o.createdAt === "string" && !Number.isNaN(Date.parse(o.createdAt)) &&
    typeof o.lastSeenAt === "string" && !Number.isNaN(Date.parse(o.lastSeenAt))
  );
}

/**
 * Elenco dei dispositivi abbinati, in ~/.config/salotto/devices.json (0600).
 * Il PC ("Questo PC") ha un token a parte in local.token: lo usano TV, impostazioni
 * sul PC e script locali.
 */
export class DeviceStore {
  private devices: Device[] = [];
  /** Solo in memoria: vale finché il server resta acceso. Al riavvio, senza telefoni, il QR ricompare. */
  private qrDismissed = false;
  private lastTouch = new Map<string, number>();
  private pcToken = "";

  constructor(
    private readonly file: string = join(CONFIG_DIR, "devices.json"),
    private readonly pcTokenFile: string = join(CONFIG_DIR, "local.token"),
    private readonly qops?: QuarantineOps,
  ) {}

  /** Vero se devices.json era rovinato e la copia non è riuscita: non lo si riscrive. */
  unsaved = false;

  /**
   * Legge il file. `legacyCode`: il vecchio codice unico (auth.json) di una versione precedente; se
   * un telefono era già collegato diventa un dispositivo, così non va riabbinato.
   */
  async load(legacy?: { code: string; wasPaired: boolean }): Promise<void> {
    let raw: string | null = null;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (raw !== null) {
      try {
        const o = JSON.parse(raw) as { devices?: unknown };
        if (!o || !Array.isArray(o.devices)) throw new Error("formato");
        const good = o.devices.filter(isDevice).slice(0, MAX_DEVICES);
        if (good.length !== o.devices.length) {
          // Voci scartate: il file verrà riscritto senza di loro, quindi prima se ne tiene una copia.
          console.error(`[devices] ${o.devices.length - good.length} voci non valide scartate`);
          if ((await keepCopy(this.file, "devices", this.qops)) === null) this.unsaved = true;
        }
        this.devices = good;
      } catch {
        // File rovinato: se ne tiene una copia e si riparte da zero (nessuno resta autorizzato per sbaglio).
        // Se la copia non riesce l'originale non si sostituisce: l'elenco vuoto vale solo in memoria.
        if ((await keepCopy(this.file, "devices", this.qops)) === null) this.unsaved = true;
        console.error("[devices] devices.json non valido: nessun telefono abbinato");
        this.devices = [];
      }
    } else if (legacy?.wasPaired && legacy.code) {
      this.devices.push({ id: randomUUID(), name: "Telefono", kind: "phone", tokenHash: hashOf(legacy.code), createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() });
      await this.save();
    }
    await this.ensurePc();
  }

  private async save(): Promise<void> {
    if (this.unsaved) {
      console.error("[devices] devices.json non riscritto: era rovinato e la copia non è riuscita");
      return;
    }
    await atomicWrite(this.file, JSON.stringify({ version: 1, devices: this.devices }, null, 2) + "\n", 0o600);
  }

  /** Il token di "Questo PC": si crea se manca o non corrisponde più all'elenco. */
  private async ensurePc(): Promise<void> {
    let token = "";
    try {
      token = (await readFile(this.pcTokenFile, "utf8")).trim();
    } catch {
      /* non c'è ancora */
    }
    const entry = this.devices.find((d) => d.id === PC_ID);
    if (token.length >= 32 && entry && eq(Buffer.from(entry.tokenHash), Buffer.from(hashOf(token)))) {
      this.pcToken = token;
      return;
    }
    token = newToken();
    const now = new Date().toISOString();
    this.devices = this.devices.filter((d) => d.id !== PC_ID);
    this.devices.unshift({ id: PC_ID, name: "Questo PC", kind: "pc", tokenHash: hashOf(token), createdAt: now, lastSeenAt: now });
    await atomicWrite(this.pcTokenFile, token + "\n", 0o600);
    await this.save();
    this.pcToken = token;
  }

  /** Il token di Questo PC, da dare solo a chi supera i controlli locali. */
  pcTokenValue(): string {
    return this.pcToken;
  }

  list(): Device[] {
    return this.devices.map((d) => ({ ...d }));
  }

  phones(): Device[] {
    return this.devices.filter((d) => d.kind === "phone");
  }

  views(online: (id: string) => boolean): DeviceView[] {
    return this.devices.map(({ id, name, kind, createdAt, lastSeenAt }) => ({ id, name, kind, createdAt, lastSeenAt, online: online(id) }));
  }

  /** Il token è di un dispositivo abbinato? Confronto a tempo costante su tutti, senza uscite anticipate. */
  verify(candidate: unknown): Device | null {
    if (typeof candidate !== "string" || candidate.length < 20 || candidate.length > 128) return null;
    const h = sha(candidate);
    let found: Device | null = null;
    for (const d of this.devices) if (eq(h, Buffer.from(d.tokenHash, "hex"))) found = d;
    return found ? { ...found } : null;
  }

  /** Nuovo telefono: ritorna il suo token (l'unica volta in cui esiste in chiaro lato server). */
  async addPhone(name: string, now = new Date()): Promise<{ device: Device; token: string }> {
    if (this.phones().length >= MAX_DEVICES) throw new Error("troppi dispositivi");
    const token = newToken();
    const device: Device = { id: randomUUID(), name: cleanName(name, "Telefono"), kind: "phone", tokenHash: hashOf(token), createdAt: now.toISOString(), lastSeenAt: now.toISOString() };
    this.devices.push(device);
    this.qrDismissed = false; // lo stato è cambiato
    await this.save();
    return { device: { ...device }, token };
  }

  /** Toglie un telefono. "Questo PC" non si rimuove. */
  async remove(id: string): Promise<boolean> {
    const d = this.devices.find((x) => x.id === id);
    if (!d || d.kind === "pc") return false;
    this.devices = this.devices.filter((x) => x.id !== id);
    this.qrDismissed = false;
    await this.save();
    return true;
  }

  /** Ultimo accesso. Si salva al massimo una volta al minuto per dispositivo. */
  async touch(id: string, now = Date.now()): Promise<void> {
    const d = this.devices.find((x) => x.id === id);
    if (!d) return;
    if (now - (this.lastTouch.get(id) ?? 0) < TOUCH_EVERY_MS) return;
    this.lastTouch.set(id, now);
    d.lastSeenAt = new Date(now).toISOString();
    await this.save();
  }

  /**
   * Il QR compare da solo quando nessun telefono è COLLEGATO adesso (`connected`, connessioni vive; "Questo PC"
   * non è un telefono), che ci siano telefoni abbinati o no, e l'utente non l'ha già chiuso in questa esecuzione.
   * Dal pulsante QR della TV si apre sempre.
   */
  qrPrompt(connected: number): boolean {
    return connected === 0 && !this.qrDismissed;
  }

  async dismissQr(): Promise<void> {
    this.qrDismissed = true;
  }
}

/** Sessioni di abbinamento: codice da 16 caratteri valido 5 minuti, usabile una volta sola. */
export class PairingSessions {
  private active = new Map<string, number>(); // codice -> scadenza (ms)
  constructor(private readonly ttlMs = PAIRING_TTL_MS, private readonly max = 8) {}

  create(now = Date.now()): { code: string; expiresAt: number } {
    this.sweep(now);
    while (this.active.size >= this.max) this.active.delete(this.active.keys().next().value!);
    const code = newPairingCode();
    const expiresAt = now + this.ttlMs;
    this.active.set(code, expiresAt);
    return { code, expiresAt };
  }

  /** true (e il codice si consuma) se il candidato è un codice valido e non scaduto. A tempo costante. */
  consume(candidate: unknown, now = Date.now()): boolean {
    this.sweep(now);
    if (typeof candidate !== "string" || candidate.length > 64) return false;
    const h = sha(normalizeCode(candidate));
    let hit: string | null = null;
    for (const code of this.active.keys()) if (eq(h, sha(code))) hit = code;
    if (!hit) return false;
    this.active.delete(hit);
    return true;
  }

  /** Il codice esiste ancora (per chiudere il popup se è scaduto). */
  has(code: string, now = Date.now()): boolean {
    this.sweep(now);
    return this.active.has(code);
  }

  private sweep(now: number): void {
    for (const [c, exp] of this.active) if (exp <= now) this.active.delete(c);
  }
}

/** Lettura una tantum del vecchio codice unico, poi il file si cancella. */
export async function takeLegacyAuth(dir: string = CONFIG_DIR): Promise<string> {
  const f = join(dir, "auth.json");
  try {
    const code = (JSON.parse(await readFile(f, "utf8")) as { code?: unknown }).code;
    return typeof code === "string" ? normalizeCode(code) : "";
  } catch {
    return "";
  } finally {
    await unlink(f).catch(() => {});
  }
}
