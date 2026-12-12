// Collega i tocchi di una superficie al motore dei gesti e ai comandi per il PC.
import { Gestures, DRAG_HOLD_MS } from "./gestures.js";
import { send, store } from "./net.js";

const FLUSH_MS = 16; // circa 60 Hz

export function createTrackpad(el) {
  let mx = 0;
  let my = 0;
  let sx = 0;
  let sy = 0;

  const flush = () => {
    const ix = Math.trunc(mx);
    const iy = Math.trunc(my);
    if (ix !== 0 || iy !== 0) {
      mx -= ix;
      my -= iy;
      send({ type: "move", dx: ix, dy: iy });
    }
    if (sx !== 0 || sy !== 0) {
      send({ type: "scroll", dx: sx, dy: sy });
      sx = sy = 0;
    }
  };
  const timer = setInterval(flush, FLUSH_MS);

  const g = new Gestures(
    {
      move: (dx, dy) => {
        mx += dx;
        my += dy;
      },
      scroll: (dx, dy) => {
        sx += dx;
        sy += dy;
      },
      click: (button) => {
        flush();
        send({ type: "click", button });
      },
      down: (button) => {
        flush();
        send({ type: "down", button });
      },
      up: (button) => {
        flush();
        send({ type: "up", button });
      },
    },
    { sensitivity: store.state?.settings?.sensitivity ?? 5 },
  );

  let holdTimer = 0;
  const touching = (v) => el.classList.toggle("touching", v);

  const onStart = (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) g.down(t.identifier, t.clientX, t.clientY, e.timeStamp);
    touching(true);
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => g.hold(performance.now()), DRAG_HOLD_MS + 10);
  };
  const onMove = (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) g.move(t.identifier, t.clientX, t.clientY, e.timeStamp);
  };
  const onEnd = (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) g.up(t.identifier, e.timeStamp);
    if (e.touches.length === 0) touching(false);
  };
  const onCancel = () => {
    g.cancel();
    touching(false);
  };
  const opts = { passive: false };
  el.addEventListener("touchstart", onStart, opts);
  el.addEventListener("touchmove", onMove, opts);
  el.addEventListener("touchend", onEnd, opts);
  el.addEventListener("touchcancel", onCancel, opts);

  // Dal PC: trascinare col mouse muove il cursore, clic = clic, rotellina = scroll, tasto destro = clic destro.
  let mouseDown = false;
  el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    mouseDown = true;
    g.down("mouse", e.clientX, e.clientY, e.timeStamp);
  });
  addEventListener("mousemove", (e) => mouseDown && g.move("mouse", e.clientX, e.clientY, e.timeStamp));
  addEventListener("mouseup", (e) => {
    if (!mouseDown) return;
    mouseDown = false;
    g.up("mouse", e.timeStamp);
  });
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    send({ type: "click", button: "right" });
  });
  el.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      sy += e.deltaY / 40;
      sx += e.deltaX / 40;
    },
    { passive: false },
  );

  return {
    setSensitivity: (l) => g.setSensitivity(l),
    destroy: () => {
      clearInterval(timer);
      clearTimeout(holdTimer);
      g.cancel();
    },
  };
}
