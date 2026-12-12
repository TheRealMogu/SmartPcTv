import { h, icon, toast } from "../js/dom.js";
import { go } from "../js/router.js";
import { on, send, sendWait, store } from "../js/net.js";
import { createTrackpad } from "../js/trackpad.js";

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
  const offState = on("state", (s) => tp.setSensitivity(s.settings?.sensitivity ?? 5));

  const el = h(
    "div",
    { class: "screen" },
    h(
      "div",
      { class: "head" },
      status.el,
      h("button", { class: "round", "aria-label": "Impostazioni", onclick: () => go("settings") }, icon("grid", 22)),
    ),
    pad,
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
      status.destroy();
      offState();
    },
  };
}
