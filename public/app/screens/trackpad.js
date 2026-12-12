import { h, icon, toast } from "../js/dom.js";
import { go } from "../js/router.js";
import { on, send, sendWait, store } from "../js/net.js";
import { createTrackpad } from "../js/trackpad.js";
import { createDpad } from "../js/dpad.js";

const MODE_KEY = "salotto.padMode";

/** Intestazione con il pallino di stato: usata da Trackpad e Tastiera. */
export function statusLine() {
  const dot = h("div", { class: "dot" });
  const txt = h("div", null);
  const set = () => {
    dot.classList.toggle("on", store.connected);
    txt.textContent = store.connected ? "Salotto · connesso" : "Salotto · non collegato";
  };
  set();
  const off = on("connection", set);
  return { el: h("div", { class: "status" }, dot, txt), destroy: off };
}

function barButton(label, ico, onclick, accent = false) {
  return h(
    "div",
    { class: "item" },
    h("button", { class: "circle" + (accent ? " accent" : ""), "aria-label": label, onclick }, icon(ico, 24)),
    h("div", { class: "lbl" }, label),
  );
}

export async function volume(delta) {
  const r = await sendWait({ type: "volume", delta });
  if (r.ok) toast(`Volume ${r.percent}%${r.muted ? " (muto)" : ""}`, 1200);
}

export function trackpadScreen() {
  const status = statusLine();
  const pad = h(
    "div",
    { class: "pad", role: "application", "aria-label": "Trackpad" },
    h("div", null, "Un dito: muovi il cursore"),
    h("div", null, "Tocca: clic"),
    h("div", null, "Due dita: scorri la pagina"),
  );
  const tp = createTrackpad(pad);
  const dpad = createDpad();
  const offState = on("state", (s) => tp.setSensitivity(s.settings?.sensitivity ?? 5));

  // Selettore Trackpad | Frecce: la scelta resta salvata sul telefono.
  let mode = localStorage.getItem(MODE_KEY) === "arrows" ? "arrows" : "trackpad";
  const area = h("div", { class: "area" });
  const segBtn = (value, label) =>
    h("button", { class: "seg-b", type: "button", role: "tab", "data-mode": value, onclick: () => setMode(value) }, label);
  const seg = h("div", { class: "seg", role: "tablist", "aria-label": "Modalità" }, segBtn("trackpad", "Trackpad"), segBtn("arrows", "Frecce"));
  function setMode(m) {
    mode = m;
    localStorage.setItem(MODE_KEY, m);
    for (const b of seg.children) {
      const on = b.dataset.mode === m;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    }
    area.replaceChildren(m === "arrows" ? dpad.el : pad);
  }
  setMode(mode);

  const el = h(
    "div",
    { class: "screen" },
    h(
      "div",
      { class: "head" },
      status.el,
      h("button", { class: "round", "aria-label": "Impostazioni", onclick: () => go("settings") }, icon("grid", 22)),
    ),
    seg,
    area,
    h(
      "div",
      { class: "bar" },
      barButton("Indietro", "back", () => send({ type: "nav", action: "back" })),
      barButton("Home", "home", () => send({ type: "nav", action: "home" })),
      barButton("Tastiera", "keyboard", () => go("keyboard"), true),
      barButton("Vol −", "volDown", () => volume(-5)),
      barButton("Vol +", "volUp", () => volume(5)),
    ),
  );
  return {
    el,
    destroy() {
      tp.destroy();
      dpad.destroy();
      status.destroy();
      offState();
    },
  };
}
