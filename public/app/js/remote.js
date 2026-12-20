// Collega i tocchi della superficie ai comandi per il PC (la logica di un dito sta in surface.js).
import { Surface } from "./surface.js";
import { send } from "./net.js";
import { tick } from "./haptics.js";

const FLUSH_MS = 16; // circa 60 Hz
const PX_PER_NOTCH = 28; // scorrimento a due dita: pixel del dito per una tacca della rotellina

/**
 * @param el   elemento che riceve i tocchi
 * @param ctl  { isMouse(): boolean, getGain(): number }
 */
export function createRemoteSurface(el, ctl) {
  let mx = 0, my = 0, sx = 0, sy = 0;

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
      // Il cursore non vibra mai.
      onMove: (dx, dy) => {
        const g = ctl.getGain();
        mx += dx * g;
        my += dy * g;
      },
      onSwipe: (dir) => {
        if (send({ type: "nav", action: "dir", dir })) tick();
      },
      onTap: (mouse) => {
        if (mouse) {
          flush();
          send({ type: "click", button: "left" });
        } else if (send({ type: "nav", action: "ok" })) tick();
      },
    },
    ctl.isMouse,
  );

  const touching = (v) => el.classList.toggle("touching", v);
  let two = null; // due dita: centro precedente. Resta finché non si alzano tutte, così l'ultimo dito non fa un gesto suo.
  const centre = (ts) => ({ x: (ts[0].clientX + ts[1].clientX) / 2, y: (ts[0].clientY + ts[1].clientY) / 2 });

  const onStart = (e) => {
    e.preventDefault();
    touching(true);
    if (e.touches.length >= 2) {
      surface.cancel();
      two = centre(e.touches);
    } else {
      const t = e.touches[0];
      surface.down(t.clientX, t.clientY, e.timeStamp);
    }
  };
  const onMove = (e) => {
    e.preventDefault();
    if (e.touches.length >= 2 && two) {
      // Due dita = scorrimento della pagina, subito, con o senza Mouse. Il gesto a un dito è già annullato:
      // niente frecce né OK/clic finché non si alzano tutte le dita.
      const c = centre(e.touches);
      sx -= (c.x - two.x) / PX_PER_NOTCH;
      sy -= (c.y - two.y) / PX_PER_NOTCH;
      two = c;
    } else if (e.touches.length === 1 && !two) {
      const t = e.touches[0];
      surface.move(t.clientX, t.clientY);
    }
  };
  const onEnd = (e) => {
    e.preventDefault();
    if (e.touches.length >= 2) two = centre(e.touches); // tre dita → due: il centro si sposta, la pagina no
    if (e.touches.length > 0) return;
    const t = e.changedTouches[0];
    if (!two && t) surface.up(t.clientX, t.clientY, e.timeStamp);
    two = null;
    surface.cancel();
    touching(false);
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

  // Da un computer (prova): il mouse si comporta come un dito.
  let mouseDown = false;
  el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    mouseDown = true;
    surface.down(e.clientX, e.clientY, e.timeStamp);
  });
  const mm = (e) => mouseDown && surface.move(e.clientX, e.clientY);
  const mu = (e) => {
    if (!mouseDown) return;
    mouseDown = false;
    surface.up(e.clientX, e.clientY, e.timeStamp);
  };
  addEventListener("mousemove", mm);
  addEventListener("mouseup", mu);
  el.addEventListener("contextmenu", (e) => e.preventDefault());

  return {
    destroy() {
      clearInterval(timer);
      removeEventListener("mousemove", mm);
      removeEventListener("mouseup", mu);
      surface.cancel();
    },
  };
}
