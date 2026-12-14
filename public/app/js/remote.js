// Superficie del telecomando: un dito = cursore relativo / scatto / tocco (logica in surface.js),
// due dita = scorrimento, mouse del PC = come un dito, rotellina = scorrimento, tasto destro = clic destro.
import { Surface, flickAction, tapAction, CURSOR_HIDE_MS } from "./surface.js";
import { send } from "./net.js";

const FLUSH_MS = 16; // circa 60 Hz

/**
 * @param el        elemento che riceve i tocchi
 * @param ctl       { getPanel(): string, getGain(): number, onVolume(delta) }
 */
export function createRemoteSurface(el, ctl) {
  let mx = 0, my = 0, sx = 0, sy = 0;
  let cursorVisible = false;
  let hideTimer = 0;
  const showCursor = () => {
    cursorVisible = true;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => (cursorVisible = false), CURSOR_HIDE_MS);
  };

  const flush = () => {
    const ix = Math.trunc(mx), iy = Math.trunc(my);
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

  const surface = new Surface(
    {
      onMove: (dx, dy) => {
        const g = ctl.getGain();
        mx += dx * g;
        my += dy * g;
        showCursor();
      },
      onFlick: (dx, dy) => {
        const a = flickAction(ctl.getPanel(), dx, dy);
        if (a.kind === "dir") send({ type: "nav", action: "dir", dir: a.dir });
        else if (a.kind === "seek") send({ type: "media", action: "seek", delta: a.delta });
        else if (a.kind === "volume") ctl.onVolume(a.delta);
      },
      onTap: () => {
        flush();
        const a = tapAction(ctl.getPanel(), cursorVisible);
        if (a === "ok") send({ type: "nav", action: "ok" });
        else if (a === "playpause") send({ type: "media", action: "playpause" });
        else {
          send({ type: "click", button: "left" });
          showCursor();
        }
      },
    },
    () => ctl.getPanel(),
  );

  const touching = (v) => el.classList.toggle("touching", v);
  let two = null; // due dita: centro precedente
  const centre = (ts) => ({ x: (ts[0].clientX + ts[1].clientX) / 2, y: (ts[0].clientY + ts[1].clientY) / 2 });

  const onStart = (e) => {
    e.preventDefault();
    touching(true);
    if (e.touches.length >= 2) {
      surface.cancel();
      two = centre(e.touches);
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      surface.down(t.clientX, t.clientY, e.timeStamp);
    }
  };
  const onMove = (e) => {
    e.preventDefault();
    if (e.touches.length >= 2 && two) {
      const c = centre(e.touches);
      sx += -(c.x - two.x) / 28;
      sy += -(c.y - two.y) / 28;
      two = c;
    } else if (e.touches.length === 1 && !two) {
      const t = e.touches[0];
      surface.move(t.clientX, t.clientY, e.timeStamp);
    }
  };
  const onEnd = (e) => {
    e.preventDefault();
    if (e.touches.length === 0) {
      const t = e.changedTouches[0];
      if (!two && t) surface.up(t.clientX, t.clientY, e.timeStamp);
      two = null;
      surface.cancel();
      touching(false);
    }
  };
  const onCancel = () => {
    surface.cancel();
    two = null;
    touching(false);
  };
  const opts = { passive: false };
  el.addEventListener("touchstart", onStart, opts);
  el.addEventListener("touchmove", onMove, opts);
  el.addEventListener("touchend", onEnd, opts);
  el.addEventListener("touchcancel", onCancel, opts);

  // Dal PC (impostazioni o prova): il mouse si comporta come un dito.
  let mouseDown = false;
  el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    mouseDown = true;
    surface.down(e.clientX, e.clientY, e.timeStamp);
  });
  const mm = (e) => mouseDown && surface.move(e.clientX, e.clientY, e.timeStamp);
  const mu = (e) => {
    if (!mouseDown) return;
    mouseDown = false;
    surface.up(e.clientX, e.clientY, e.timeStamp);
  };
  addEventListener("mousemove", mm);
  addEventListener("mouseup", mu);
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
    destroy() {
      clearInterval(timer);
      clearTimeout(hideTimer);
      removeEventListener("mousemove", mm);
      removeEventListener("mouseup", mu);
      surface.cancel();
    },
    /** Test: il cursore risulta visibile? */
    get cursorVisible() {
      return cursorVisible;
    },
  };
}
