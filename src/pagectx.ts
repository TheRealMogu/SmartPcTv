// Che cosa c'è sul PC in questo momento: una lettura della scheda via DevTools, fatta quando arriva una freccia o un OK.
// Serve solo al server, per decidere se la freccia sposta il focus o va dritta al player. Al telefono non arriva nulla.
import { cdp } from "./chrome.js";
import { HOST, PORT } from "./config.js";

/** Il video principale (il più grande tra quelli visibili). */
export interface VideoProbe {
  playing: boolean;
  muted: boolean;
  /** Quota dell'area della finestra occupata dal video, 0-1. */
  area: number;
}

export interface Probe {
  video: VideoProbe | null;
  /** A schermo intero c'è un player (un video, o un riquadro esterno che lo contiene). */
  fullscreen: boolean;
  /** Un campo di testo ha il focus. */
  editing: boolean;
  /** Quante "card" cliccabili con immagine (griglia di un catalogo). */
  cards: number;
  /** Pagina di Salotto con navigazione propria (impostazioni TV): vuole i tasti veri. */
  selfNav: boolean;
  /** Larghezza dello schermo in pixel (per tarare il cursore del telefono). */
  sw: number;
}

/** Sotto questa quota il video non conta (anteprime, pubblicità). */
export const VIDEO_MIN_AREA = 0.2;
/** Da qui in su la pagina è un catalogo: un video muto è un'anteprima che parte da sola, non un film. */
export const CARDS_MIN = 6;

/** Le frecce sono del player? Sì se è a schermo intero o se il video è in riproduzione. */
export function inPlayer(p: Probe): boolean {
  if (p.fullscreen) return true;
  const v = p.video;
  return !!v && v.playing && v.area >= VIDEO_MIN_AREA && !(v.muted && p.cards >= CARDS_MIN);
}

/** Espressione eseguita nella pagina (una sola, senza dipendenze, senza lasciare nulla nella pagina). Ritorna una stringa JSON o null. */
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
  const video = best && { playing: !best.paused && !best.ended, muted: best.muted || best.volume === 0, area: bestA / Math.max(1, W * H) };
  const fs = document.fullscreenElement;
  const fullscreen = !!fs && (fs.matches("video, iframe") || !!fs.querySelector("video, iframe") || (!!best && fs.getRootNode() !== best.getRootNode()) || !!fs.shadowRoot);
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
  return JSON.stringify({ video, fullscreen, editing, cards, sw: screen.width,
    selfNav: location.origin === ${JSON.stringify(salottoOrigin)} && document.documentElement.hasAttribute("data-salotto-nav") });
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
  const v = o.video;
  return {
    video: v && typeof v === "object" ? { playing: v.playing === true, muted: v.muted === true, area: Math.min(1, Math.max(0, n(v.area))) } : null,
    fullscreen: o.fullscreen === true,
    editing: o.editing === true,
    cards: Math.max(0, Math.floor(n(o.cards))),
    selfNav: o.selfNav === true,
    sw: Math.min(16384, Math.max(320, n(o.sw, 1920))),
  };
}

/** Legge la scheda di Salotto. null se Chrome o la pagina non rispondono. */
export async function readProbe(ev: (expr: string) => Promise<unknown> = evaluate): Promise<Probe | null> {
  try {
    return parseProbe(await ev(probeExpression()));
  } catch {
    return null;
  }
}

async function evaluate(expression: string): Promise<unknown> {
  const r = (await cdp("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: unknown } };
  return r.result?.value;
}
