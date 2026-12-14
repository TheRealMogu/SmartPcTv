// Superficie del telecomando: logica pura (niente DOM, niente tempo reale) per poterla provare.
// Riproduce design/mockup/Remoto.dc.html: trascinamento = cursore relativo, tocco = clic/OK/play,
// scatto veloce = freccia / ±10 s / volume. Nei primi 260 ms con Frecce o Media il movimento resta
// in attesa, così scatto e trascinamento non si confondono.

export const FLICK_DIST = 36; // px del dito
export const FLICK_MS = 260;
export const TAP_DIST = 10;
export const TAP_MS = 320;
export const GATE_MS = 260;
export const CURSOR_HIDE_MS = 3000;
export const MIN_STEP = 0.5; // px: sotto, non è un movimento

/** Pannelli (e quindi comportamento della superficie). */
export const PANELS = ["pad", "catalogo", "video", "testo"];

/** Pannelli in cui lo scatto ha un significato: lì i primi 260 ms sono riservati. */
export const isGated = (panel) => panel === "catalogo" || panel === "video";

/** Quanti pixel del dito servono per attraversare tutta la larghezza dello schermo, dalla sensibilità 1-10. Default (5) = 300. */
const FINGER_PX = [600, 500, 400, 340, 300, 260, 220, 190, 165, 140];
export function fingerPxForWidth(level) {
  const l = Math.min(10, Math.max(1, Math.round(Number(level) || 5)));
  return FINGER_PX[l - 1];
}

/** Moltiplicatore dal pixel del dito al pixel dello schermo del PC. */
export function cursorGain(level, screenWidth = 1920) {
  return Math.max(1, screenWidth) / fingerPxForWidth(level);
}

/**
 * Scelta del pannello. In Auto segue il contesto letto dal server; da solo, a mano, resta fisso.
 * Il pulsante Tastiera (kbd) forza il pannello Testo.
 */
export function panelFor({ mode, ctx, kbd }) {
  if (kbd) return "testo";
  if (mode === "auto") return { catalogo: "catalogo", video: "video", testo: "testo", pagina: "pad" }[ctx] ?? "pad";
  return { trackpad: "pad", frecce: "catalogo", media: "video" }[mode] ?? "pad";
}

export const CTX_NAMES = { catalogo: "Catalogo", video: "Video", testo: "Testo", pagina: "Pagina" };
/** Annulla del toast: il modo manuale equivalente al contesto che c'era prima. */
export const UNDO_MODE = { catalogo: "frecce", video: "media", pagina: "trackpad", testo: "trackpad" };

/** Cosa fa un tocco sulla superficie. */
export function tapAction(panel, cursorVisible) {
  if (cursorVisible) return "click";
  if (panel === "catalogo") return "ok";
  if (panel === "video") return "playpause";
  return "click";
}

/** Cosa fa uno scatto: { kind: "dir"|"seek"|"volume"|null, ... } */
export function flickAction(panel, dx, dy) {
  const horizontal = Math.abs(dx) > Math.abs(dy);
  if (panel === "catalogo") return { kind: "dir", dir: horizontal ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up" };
  if (panel === "video") return horizontal ? { kind: "seek", delta: dx > 0 ? 10 : -10 } : { kind: "volume", delta: dy < 0 ? 5 : -5 };
  return { kind: null };
}

/**
 * Un dito sulla superficie. `now` è sempre passato da fuori (millisecondi).
 * Uscite: onMove(dx, dy) in pixel del dito, onFlick(dx, dy), onTap().
 */
export class Surface {
  constructor(out, getPanel) {
    this.out = out;
    this.getPanel = getPanel;
    this.p = null;
  }

  down(x, y, now) {
    this.p = { x, y, lx: x, ly: y, t: now, moved: false };
  }

  move(x, y, now) {
    const p = this.p;
    if (!p) return;
    const dx = x - p.lx;
    const dy = y - p.ly;
    p.lx = x;
    p.ly = y;
    if (isGated(this.getPanel()) && now - p.t < GATE_MS) return; // riservato allo scatto
    if (Math.abs(dx) + Math.abs(dy) < MIN_STEP) return;
    p.moved = true;
    this.out.onMove(dx, dy);
  }

  up(x, y, now) {
    const p = this.p;
    if (!p) return;
    this.p = null;
    const dx = x - p.x;
    const dy = y - p.y;
    const dist = Math.hypot(dx, dy);
    const dt = now - p.t;
    if (!p.moved && dist > FLICK_DIST && dt < FLICK_MS) return this.out.onFlick(dx, dy);
    if (!p.moved && dist < TAP_DIST && dt < TAP_MS) return this.out.onTap();
  }

  cancel() {
    this.p = null;
  }
}
