import { h, icon } from "./dom.js";
import { send } from "./net.js";

const REPEAT_AFTER_MS = 350;
const REPEAT_EVERY_MS = 110;

const ARROWS = {
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  left: "M15 6l-6 6 6 6",
  right: "M9 6l6 6-6 6",
};

function arrowIcon(dir) {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("width", "40");
  s.setAttribute("height", "40");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", ARROWS[dir]);
  s.append(p);
  return s;
}

/**
 * Croce direzionale: su, giù, sinistra, destra e OK al centro.
 * Tenendo premuta una freccia lo spostamento si ripete (dopo 350 ms, ogni 110 ms).
 */
export function createDpad() {
  const timers = new Set();
  const stopAll = () => {
    for (const t of timers) (clearTimeout(t), clearInterval(t));
    timers.clear();
  };

  const key = (dir, label) => {
    const b = h("button", { class: `dkey ${dir}`, type: "button", "aria-label": label }, arrowIcon(dir));
    let hold = 0, rep = 0;
    const fire = () => send({ type: "nav", action: "dir", dir });
    const stop = () => {
      clearTimeout(hold);
      clearInterval(rep);
      timers.delete(hold);
      timers.delete(rep);
      b.classList.remove("pressed");
    };
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      b.classList.add("pressed");
      fire();
      hold = setTimeout(() => {
        rep = setInterval(fire, REPEAT_EVERY_MS);
        timers.add(rep);
      }, REPEAT_AFTER_MS);
      timers.add(hold);
    });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, stop);
    // Tastiera (impostazioni sul PC o accessibilità): un clic senza puntatore = una freccia.
    b.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fire();
      }
    });
    return b;
  };

  const ok = h("button", { class: "dkey ok", type: "button", "aria-label": "OK", onclick: () => send({ type: "nav", action: "ok" }) }, "OK");
  const el = h(
    "div",
    { class: "dpad", role: "group", "aria-label": "Frecce" },
    key("up", "Su"),
    key("left", "Sinistra"),
    ok,
    key("right", "Destra"),
    key("down", "Giù"),
  );
  return { el, destroy: stopAll };
}
