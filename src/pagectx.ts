// Che cosa si sta facendo sul PC: lettura della scheda attiva via DevTools e classificazione.
// Il telefono, in modo Auto, sceglie da qui il pannello (Catalogo, Video, Testo, Pagina).
import { cdp } from "./chrome.js";
import { HOST, PORT } from "./config.js";

export type Ctx = "catalogo" | "video" | "testo" | "pagina";

/** Che cosa dice la pagina del suo video principale (il più grande tra quelli visibili). */
export interface VideoProbe {
  /** Secondi: posizione e durata (0 se sconosciuta o diretta). */
  t: number;
  d: number;
  paused: boolean;
  ended: boolean;
  rate: number;
  /** Quota dell'area della finestra occupata dal video, 0-1. */
  area: number;
  fullscreen: boolean;
  /** Tracce di sottotitoli disponibili e se una è accesa. */
  subsAvailable: boolean;
  subsOn: boolean;
}

export interface Probe {
  video: VideoProbe | null;
  /** Un campo di testo ha il focus. */
  editing: boolean;
  /** Quante "card" cliccabili con immagine (griglia di un catalogo). */
  cards: number;
  /** Pagina di Salotto stessa (home TV, impostazioni): si naviga con le frecce come un catalogo. */
  salotto: boolean;
  /** Origine della pagina (solo per ricordare quali controlli non rispondono su quel sito). */
  origin: string;
  /** Larghezza e altezza dello schermo in pixel (per tarare il cursore). */
  sw: number;
  sh: number;
}

/** Soglie del classificatore. */
export const CARDS_MIN = 6;
export const VIDEO_MIN_AREA = 0.2; // sotto questa quota il video non conta (anteprime, pubblicità)
export const VIDEO_BIG_AREA = 0.5; // sopra, resta "Video" anche in pausa
export const HYSTERESIS_MS = 700;

/**
 * Testo > Video > Catalogo > Pagina.
 * Video: visibile e in riproduzione, oppure grande (≥ 50 % della finestra) anche in pausa:
 * mettendo in pausa un film non si deve perdere la barra di avanzamento.
 */
export function classify(p: Probe | null): Ctx {
  if (!p) return "pagina";
  if (p.editing) return "testo";
  const v = p.video;
  if (v && v.area >= VIDEO_MIN_AREA && ((!v.paused && !v.ended) || v.area >= VIDEO_BIG_AREA)) return "video";
  if (p.salotto || p.cards >= CARDS_MIN) return "catalogo";
  return "pagina";
}

/**
 * Isteresi: il valore cambia solo se la nuova lettura resta uguale per almeno `ms`.
 * Una lettura isolata (un fotogramma di transizione) non cambia nulla.
 */
export class Hysteresis<T> {
  private candidate: T;
  private since = 0;
  constructor(private current: T, private readonly ms = HYSTERESIS_MS) {
    this.candidate = current;
  }
  get value(): T {
    return this.current;
  }
  feed(raw: T, now: number): T {
    if (raw === this.current) {
      this.candidate = raw;
      return this.current;
    }
    if (raw !== this.candidate) {
      this.candidate = raw;
      this.since = now;
      return this.current;
    }
    if (now - this.since >= this.ms) this.current = raw;
    return this.current;
  }
}

/**
 * Espressione eseguita nella pagina (una sola, senza dipendenze, senza lasciare nulla nella pagina).
 * Sceglie il video più grande tra quelli visibili. Ritorna una stringa JSON o null.
 */
export function probeExpression(salottoOrigin = `http://${HOST}:${PORT}`): string {
  return `(() => { try {
  const W = innerWidth, H = innerHeight;
  const area = (r) => Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0));
  let best = null, bestA = 0;
  for (const v of document.querySelectorAll("video")) {
    const cs = getComputedStyle(v);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const a = area(v.getBoundingClientRect());
    if (a > bestA) { best = v; bestA = a; }
  }
  let video = null;
  if (best && bestA > 0) {
    const tracks = [...best.textTracks].filter((t) => t.kind === "subtitles" || t.kind === "captions");
    video = {
      t: best.currentTime || 0, d: Number.isFinite(best.duration) ? best.duration : 0,
      paused: best.paused, ended: best.ended, rate: best.playbackRate,
      area: bestA / Math.max(1, W * H), fullscreen: !!document.fullscreenElement,
      subsAvailable: tracks.length > 0, subsOn: tracks.some((t) => t.mode === "showing"),
    };
  }
  let ae = document.activeElement;
  while (ae && ae.shadowRoot && ae.shadowRoot.activeElement) ae = ae.shadowRoot.activeElement;
  const tag = ae && ae.tagName;
  const editing = !!ae && (tag === "TEXTAREA" || ae.isContentEditable === true ||
    (tag === "INPUT" && !/^(button|checkbox|radio|submit|reset|file|image|range|color)$/i.test(ae.type)));
  let cards = 0, seen = 0;
  for (const el of document.querySelectorAll("a[href], [role=link], [role=button], button, [tabindex]")) {
    if (++seen > 600) break;
    const r = el.getBoundingClientRect();
    if (r.width < 90 || r.height < 60 || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) continue;
    if (el.querySelector("img, picture, video, canvas, svg image") || getComputedStyle(el).backgroundImage !== "none") cards++;
  }
  return JSON.stringify({ video, editing, cards, salotto: location.origin === ${JSON.stringify(salottoOrigin)},
    origin: location.origin, sw: screen.width, sh: screen.height });
} catch (e) { return null; } })()`;
}

/** Legge e controlla la risposta della pagina: tutto ciò che non torna vale "nessuna lettura". */
export function parseProbe(raw: unknown): Probe | null {
  if (typeof raw !== "string") return null;
  let o: any;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null) return null;
  const n = (v: unknown, def = 0) => (typeof v === "number" && Number.isFinite(v) ? v : def);
  let video: VideoProbe | null = null;
  if (o.video && typeof o.video === "object") {
    const v = o.video;
    video = {
      t: Math.max(0, n(v.t)), d: Math.max(0, n(v.d)), paused: v.paused === true, ended: v.ended === true, rate: n(v.rate, 1) || 1,
      area: Math.min(1, Math.max(0, n(v.area))), fullscreen: v.fullscreen === true, subsAvailable: v.subsAvailable === true, subsOn: v.subsOn === true,
    };
  }
  return {
    video,
    editing: o.editing === true,
    cards: Math.max(0, Math.floor(n(o.cards))),
    salotto: o.salotto === true,
    origin: typeof o.origin === "string" ? o.origin.slice(0, 200) : "",
    sw: Math.min(16384, Math.max(320, n(o.sw, 1920))),
    sh: Math.min(16384, Math.max(240, n(o.sh, 1080))),
  };
}

/** Legge la scheda attiva. null se Chrome non risponde. */
export async function readProbe(ev: (expr: string) => Promise<unknown> = defaultEval): Promise<Probe | null> {
  try {
    return parseProbe(await ev(probeExpression()));
  } catch {
    return null;
  }
}

async function defaultEval(expression: string): Promise<unknown> {
  const r = (await cdp("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: unknown } };
  return r.result?.value;
}

/** Messaggio per i telefoni. `video` solo se c'è un video visibile. */
export interface PageState {
  ctx: Ctx;
  video: (VideoProbe & { blocked: string[] }) | null;
  sw: number;
  sh: number;
}

/**
 * Legge la scheda ogni ~300 ms finché c'è almeno un telefono collegato e avvisa solo
 * quando qualcosa cambia (contesto, o posizione/stato del video).
 */
/**
 * Ogni quanto si legge la scheda mentre c'è un telefono collegato. L'isteresi chiede 700 ms di
 * stato stabile: con letture al secondo il cambio arrivava dopo 1-2 secondi; a 300 ms arriva
 * dopo circa 900 ms (letture a 0, 300, 600, 900).
 */
export const WATCH_EVERY_MS = 300;

export class PageWatcher {
  private timer: NodeJS.Timeout | null = null;
  private hyst = new Hysteresis<Ctx>("pagina");
  private last = "";
  private busy = false;
  /** Controlli che su una certa origine non hanno risposto: il telefono li disattiva. */
  private blocked = new Map<string, Set<string>>();
  private origin = "";
  state: PageState = { ctx: "pagina", video: null, sw: 1920, sh: 1080 };

  constructor(
    private readonly onChange: (s: PageState) => void,
    private readonly read: () => Promise<Probe | null> = readProbe,
    private readonly now: () => number = Date.now,
    private readonly everyMs = WATCH_EVERY_MS,
  ) {}

  /** Durata dell'ultima lettura: se Chrome è lento si rallenta, così la sonda non lo affanna. */
  private lastMs = 0;

  private gen = 0;

  start(): void {
    if (this.timer) return;
    const mine = ++this.gen;
    const loop = async () => {
      const t0 = this.now();
      await this.tick();
      this.lastMs = this.now() - t0;
      // Dopo stop() (o stop() e start()) questo giro non si riprogramma: resta un solo ciclo.
      if (this.gen === mine && this.timer) this.timer = setTimeout(() => void loop(), Math.max(this.everyMs, this.lastMs * 2));
    };
    this.timer = setTimeout(() => void loop(), 0);
  }

  stop(): void {
    this.gen++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Un controllo non ha avuto effetto su questo sito. */
  markBlocked(control: string): void {
    let s = this.blocked.get(this.origin);
    if (!s) this.blocked.set(this.origin, (s = new Set()));
    s.add(control);
    this.last = ""; // forza l'invio
  }

  /** Lettura immediata dopo un comando, ma solo se il controllo è attivo (c'è almeno un telefono collegato). */
  refresh(): Promise<void> {
    return this.timer ? this.tick() : Promise.resolve();
  }

  /** Lettura immediata (dopo un comando): niente attesa del prossimo secondo. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p = await this.read();
      this.origin = p?.origin ?? "";
      const ctx = this.hyst.feed(classify(p), this.now());
      const blocked = [...(this.blocked.get(this.origin) ?? [])].sort();
      const video = p?.video ? { ...p.video, blocked } : null;
      const next: PageState = { ctx, video, sw: p?.sw ?? 1920, sh: p?.sh ?? 1080 };
      // La posizione del video si arrotonda al secondo: cambia ogni secondo, non di più.
      const key = JSON.stringify({ ...next, video: video && { ...video, t: Math.round(video.t), d: Math.round(video.d) } });
      this.state = next;
      if (key !== this.last) {
        this.last = key;
        this.onChange(next);
      }
    } finally {
      this.busy = false;
    }
  }
}
