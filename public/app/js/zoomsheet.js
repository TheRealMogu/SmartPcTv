// Foglio dello zoom: −, livello, +. Vale per il dominio del sito aperto sulla TV e si ricorda.
// Toccando il livello si torna al predefinito.
import { h } from "./dom.js";
import { on, send, store } from "./net.js";
import { tick } from "./haptics.js";

const MIN = 90;
const MAX = 200;

/** Apre il foglio. Ritorna la funzione che lo chiude; si chiude da solo quando la TV torna alla home. */
export function openZoom() {
  const wrap = document.getElementById("sheet");
  const press = (msg) => () => send({ type: "zoom", ...msg }) && tick();
  const minus = h("button", { class: "step", type: "button", "aria-label": "Rimpicciolisci", onclick: press({ dir: -1 }) }, "−");
  const plus = h("button", { class: "step", type: "button", "aria-label": "Ingrandisci", onclick: press({ dir: 1 }) }, "+");
  const level = h("button", { class: "level", type: "button", "aria-live": "polite", onclick: press({ reset: true }) });
  const note = h("p", null);

  const show = (percent) => {
    level.textContent = `${percent}%`;
    level.setAttribute("aria-label", `Zoom ${percent}%. Tocca per il predefinito`);
    minus.disabled = percent <= MIN;
    plus.disabled = percent >= MAX;
  };
  const paint = (st) => {
    if (!st?.currentSiteId) return close();
    show(st.currentZoom);
    note.textContent = `Tocca il numero per tornare al predefinito (${st.zoom?.start ?? 150}%).`;
  };

  let open = true;
  const offs = [];
  const onKey = (e) => e.key === "Escape" && close();
  function close() {
    if (!open) return;
    open = false;
    for (const off of offs) off();
    removeEventListener("keydown", onKey);
    wrap.onclick = null;
    wrap.hidden = true;
    wrap.replaceChildren();
  }

  wrap.replaceChildren(
    h(
      "div",
      { class: "sheet zoom-sheet", role: "dialog", "aria-modal": "true", "aria-label": "Zoom del sito" },
      h("div", { class: "steps" }, minus, level, plus),
      note,
      h("button", { class: "btn", type: "button", onclick: close }, "Chiudi"),
    ),
  );
  wrap.onclick = (e) => e.target === wrap && close();
  wrap.hidden = false;
  addEventListener("keydown", onKey);
  offs.push(on("state", paint), on("result", (r) => r.cmd === "zoom" && r.ok && show(r.percent)));
  paint(store.state);
  return close;
}
