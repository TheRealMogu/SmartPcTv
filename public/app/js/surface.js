// Superficie del telecomando: logica pura (niente DOM, niente tempo reale) per poterla provare.
// Riproduce design/mockup/Remoto.dc.html. Due soli comportamenti, scelti dall'interruttore Mouse:
//   spento  scorrimento (>= 30 px) = una freccia, tocco = OK. Un passo per scorrimento, quando il dito si alza.
//   acceso  trackpad relativo: trascina = cursore, tocco = clic.
// Due dita = scorrimento della pagina in entrambi i modi (in remote.js): annullano il gesto a un dito.

export const SWIPE_DIST = 30; // px del dito
export const TAP_DIST = 10;
export const TAP_MS = 350;
/** Mouse: sotto questa distanza il cursore resta fermo, così un tocco un po' mosso clicca dove si era puntato. */
export const MOVE_START = 4;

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

/** Direzione di uno scorrimento: l'asse in cui il dito ha fatto più strada. */
export function swipeDir(dx, dy) {
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
}

/**
 * Un dito sulla superficie. `now` è sempre passato da fuori (millisecondi).
 * Uscite: onMove(dx, dy) in pixel del dito (solo Mouse), onSwipe(dir) (solo frecce), onTap().
 */
export class Surface {
  constructor(out, isMouse) {
    this.out = out;
    this.isMouse = isMouse;
    this.p = null;
  }

  down(x, y, now) {
    // Il modo si fissa quando il dito si appoggia: non cambia a metà gesto.
    this.p = { x, y, lx: x, ly: y, t: now, far: 0, mouse: this.isMouse(), moving: false };
  }

  move(x, y) {
    const p = this.p;
    if (!p) return;
    p.far = Math.max(p.far, Math.hypot(x - p.x, y - p.y));
    if (!p.mouse) return;
    if (!p.moving) {
      if (p.far < MOVE_START) return;
      p.moving = true;
      p.lx = x;
      p.ly = y;
      return;
    }
    const dx = x - p.lx;
    const dy = y - p.ly;
    p.lx = x;
    p.ly = y;
    if (dx !== 0 || dy !== 0) this.out.onMove(dx, dy);
  }

  up(x, y, now) {
    const p = this.p;
    if (!p) return;
    this.move(x, y);
    this.p = null;
    if (p.far < TAP_DIST && now - p.t < TAP_MS) return this.out.onTap(p.mouse);
    const dx = x - p.x;
    const dy = y - p.y;
    if (!p.mouse && Math.hypot(dx, dy) >= SWIPE_DIST) this.out.onSwipe(swipeDir(dx, dy));
  }

  cancel() {
    this.p = null;
  }
}
