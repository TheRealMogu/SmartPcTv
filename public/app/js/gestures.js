// Motore dei gesti del trackpad. Puro: niente DOM, niente tempo reale, così si
// prova con test automatici. Riceve dita e istanti, chiama i callback.
//
//   un dito che scorre        -> move(dx, dy)            (con leggera accelerazione)
//   tocco                     -> click("left")
//   due dita che scorrono     -> scroll(dx, dy)          (in tacche, pagina "naturale")
//   tocco con due dita        -> click("right")
//   doppio tocco              -> click("left") due volte (il sistema lo legge come doppio clic)
//   doppio tocco e trascina   -> down(), move()..., up()

export const TAP_MS = 250;
export const TAP_SLOP = 8; // px: oltre, non è più un tocco
export const DOUBLE_MS = 300; // tra i due tocchi
export const DOUBLE_DIST = 40; // px: i due tocchi devono essere vicini
export const DRAG_HOLD_MS = 120; // tenuto premuto dopo il tocco: inizia il trascinamento
export const DRAG_SLOP = 6;
export const PX_PER_NOTCH = 28; // scroll: pixel del dito per una tacca della rotellina

/** Moltiplicatore base dalla sensibilità 1-10 (impostazione salvata). */
export function baseGain(level) {
  const l = Math.min(10, Math.max(1, Number(level) || 5));
  return 0.9 + 0.55 * l;
}

/** Leggera accelerazione: più il dito è veloce, più il cursore corre. speed in px/ms. */
export function accel(speed) {
  return 1 + 0.8 * Math.min(speed / 1.2, 1);
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class Gestures {
  /**
   * @param {{move:Function, click:Function, down:Function, up:Function, scroll:Function}} out
   * @param {{sensitivity?: number}} [opts]
   */
  constructor(out, opts = {}) {
    this.out = out;
    this.sensitivity = opts.sensitivity ?? 5;
    this.reset();
    this.lastTap = null;
  }

  reset() {
    this.mode = "idle"; // idle | move | scroll | pending | drag | ignore
    this.fingers = new Map(); // id -> {x, y}
    this.start = null; // {t, x, y} del primo appoggio
    this.moved = false;
    this.maxFingers = 0;
    this.lastT = 0;
  }

  setSensitivity(level) {
    this.sensitivity = level;
  }

  /** Un dito si appoggia. */
  down(id, x, y, t) {
    const had = this.fingers.size;
    this.fingers.set(id, { x, y });
    this.maxFingers = Math.max(this.maxFingers, this.fingers.size);
    if (had === 0) {
      this.start = { t, x, y };
      this.moved = false;
      this.lastT = t;
      const lt = this.lastTap;
      if (lt && t - lt.t < DOUBLE_MS && dist(lt, { x, y }) < DOUBLE_DIST) {
        this.mode = "pending"; // secondo tocco: doppio clic o trascinamento?
      } else {
        this.mode = "move";
      }
    } else if (had === 1 && (this.mode === "move" || this.mode === "pending")) {
      // Arriva il secondo dito: è un gesto a due dita (scroll o clic destro).
      this.mode = "scroll";
      this.lastTap = null;
    } else if (this.mode === "scroll" || this.mode === "drag") {
      /* tre o più dita: nessun effetto in più */
    }
  }

  /** Un dito si sposta. */
  move(id, x, y, t) {
    const f = this.fingers.get(id);
    if (!f) return;
    const dx = x - f.x;
    const dy = y - f.y;
    const dt = Math.max(4, t - this.lastT);

    if (this.mode === "scroll") {
      // Media dei due spostamenti (con un solo dito che si muove conta la metà: va bene).
      const n = Math.max(1, this.fingers.size);
      f.x = x;
      f.y = y;
      this.lastT = t;
      if (this.start && dist(this.start, { x, y }) > TAP_SLOP) this.moved = true;
      if (this.fingers.size >= 2) {
        // dedotta una sola volta per evento: ogni dito porta il suo contributo
        this.out.scroll((-dx / PX_PER_NOTCH) / n, (-dy / PX_PER_NOTCH) / n);
      }
      return;
    }

    f.x = x;
    f.y = y;
    if (this.start && dist(this.start, { x, y }) > TAP_SLOP) this.moved = true;

    if (this.mode === "pending") {
      const held = t - this.start.t;
      if (dist(this.start, { x, y }) > DRAG_SLOP || held >= DRAG_HOLD_MS) {
        this.mode = "drag";
        this.lastTap = null;
        this.out.down("left");
      } else {
        return;
      }
    }
    if (this.mode === "move" || this.mode === "drag") {
      const speed = Math.hypot(dx, dy) / dt;
      const g = baseGain(this.sensitivity) * accel(speed);
      this.lastT = t;
      if (dx !== 0 || dy !== 0) this.out.move(dx * g, dy * g);
    }
  }

  /** Un dito si stacca. */
  up(id, t) {
    if (!this.fingers.has(id)) return;
    this.fingers.delete(id);
    if (this.fingers.size > 0) return; // aspettiamo che si alzino tutte

    const dur = this.start ? t - this.start.t : 0;
    const tapLike = !this.moved && dur < TAP_MS;
    switch (this.mode) {
      case "move":
        if (tapLike) {
          this.out.click("left");
          this.lastTap = { t, x: this.start.x, y: this.start.y };
        }
        break;
      case "pending":
        // Secondo tocco breve: secondo clic. Se invece è stato tenuto premuto senza muoversi,
        // parte comunque come trascinamento (gestito in move/hold) o si ignora.
        if (dur < DRAG_HOLD_MS) this.out.click("left");
        this.lastTap = null;
        break;
      case "scroll":
        if (tapLike && this.maxFingers === 2) this.out.click("right");
        break;
      case "drag":
        this.out.up("left");
        break;
    }
    this.reset();
  }

  /** Da chiamare con un timer mentre un dito è fermo: il tenere premuto avvia il trascinamento. */
  hold(t) {
    if (this.mode === "pending" && this.start && t - this.start.t >= DRAG_HOLD_MS) {
      this.mode = "drag";
      this.lastTap = null;
      this.out.down("left");
    }
  }

  /** Annulla tutto (es. perdita del contatto). */
  cancel() {
    if (this.mode === "drag") this.out.up("left");
    this.reset();
  }
}
