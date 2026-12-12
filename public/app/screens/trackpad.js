import { h, icon, toast } from "../js/dom.js";
import { go } from "../js/router.js";
import { on, send, sendWait, store } from "../js/net.js";
import { createTrackpad } from "../js/trackpad.js";
import { createDpad } from "../js/dpad.js";
import { iconEl } from "./sites.js";

export const ZOOMS = [100, 125, 150, 175, 200];

/** Siti da mostrare nella riga dei tasti rapidi: stesso ordine della home, filtrati dalle impostazioni. */
export function quickSites(state) {
  const qk = state?.settings?.quickKeys ?? { enabled: true, ids: null };
  if (!qk.enabled) return [];
  const all = state?.sites ?? [];
  return qk.ids ? all.filter((x) => qk.ids.includes(x.id)) : all;
}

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

  // Riga dei tasti rapidi: scorre in orizzontale, stesso modo di aprire dei siti della home.
  const quick = h("div", { class: "quick", role: "toolbar", "aria-label": "Siti" });
  const drawQuick = () => {
    const st = store.state;
    const sites = quickSites(st);
    quick.hidden = sites.length === 0;
    quick.replaceChildren(
      ...sites.map((x) => {
        const b = h(
          "button",
          { class: "qk" + (x.id === st?.currentSiteId ? " on" : ""), type: "button", "aria-label": x.name, "aria-current": x.id === st?.currentSiteId ? "true" : null, onclick: () => send({ type: "open", id: x.id }) },
          iconEl(x, "icon q"),
          h("div", { class: "qn" }, x.name),
        );
        return b;
      }),
    );
  };

  // Zoom del sito aperto: appare solo quando la TV è su un sito.
  const zoomVal = h("span", { class: "zv" }, "100%");
  const zoomBtn = (label, dir, sign) => h("button", { class: "zb", type: "button", "aria-label": label, onclick: () => send({ type: "zoom", dir }) }, sign);
  const zoomBox = h("div", { class: "zoom", hidden: true }, zoomBtn("Riduci zoom", -1, "−"), zoomVal, zoomBtn("Ingrandisci zoom", 1, "+"));
  const drawZoom = () => {
    const st = store.state;
    zoomBox.hidden = !st?.currentSiteId;
    zoomVal.textContent = `${st?.currentZoom ?? 100}%`;
  };
  drawQuick();
  drawZoom();
  const offQuick = on("state", () => { drawQuick(); drawZoom(); });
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
    h("div", { class: "segrow" }, seg, zoomBox),
    quick,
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
      offQuick();
    },
  };
}
