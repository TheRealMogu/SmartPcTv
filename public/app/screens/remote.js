// Telecomando (design/mockup/Remoto.dc.html): stato, una superficie grande, tre tasti grandi, quattro piccoli.
// Con un sito aperto, in un angolo della superficie, «Aa» apre lo zoom.
import { h, icon, toast } from "../js/dom.js";
import { go } from "../js/router.js";
import { on, send, sendWait, store } from "../js/net.js";
import { createRemoteSurface } from "../js/remote.js";
import { cursorGain } from "../js/surface.js";
import { openKeyboard } from "../js/kbsheet.js";
import { openZoom } from "../js/zoomsheet.js";
import { tick, tickAgain } from "../js/haptics.js";

/** Interruttore Mouse: resta com'è anche passando dalle impostazioni, finché non lo si spegne. */
let mouse = false;

function statusLine() {
  const dot = h("div", { class: "dot" });
  const txt = h("div", null);
  const set = () => {
    dot.classList.toggle("on", store.connected);
    txt.textContent = store.connected ? "Salotto" : "Salotto · non collegato";
  };
  set();
  const off = on("connection", set);
  return { el: h("div", { class: "status", role: "status" }, dot, txt), destroy: off };
}

async function volume(delta) {
  const r = await sendWait({ type: "volume", delta });
  if (r.ok) toast(`Volume ${r.percent}%${r.muted ? " (muto)" : ""}`, 1200);
}

/** Tasto con un colpetto a ogni pressione. */
const key = (label, ico, size, onclick, text) =>
  h("button", { class: "key", type: "button", "aria-label": label, onclick: () => (tick(), onclick()) }, icon(ico, size), text ? label : null);

export function remoteScreen() {
  const status = statusLine();
  const tag = h("div", { class: "tag" }, "Mouse");
  const hint = h("div", { class: "hint" });
  let closeZoom = () => {};
  const zoomKey = h("button", { class: "aa", type: "button", "aria-label": "Zoom del sito", onclick: () => (tick(), (closeZoom = openZoom())) }, "Aa");
  // Il tocco sul pulsante non è un gesto della superficie.
  for (const t of ["touchstart", "touchmove", "touchend", "touchcancel", "mousedown"]) zoomKey.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  const paintZoom = (st = store.state) => (zoomKey.hidden = !st?.currentSiteId);
  paintZoom();
  const offZoom = on("state", (st) => paintZoom(st));
  const surf = h("div", { class: "surf", role: "application", "aria-label": "Superficie del telecomando" }, tag, zoomKey, hint);
  const mouseKey = key("Mouse", "cursor", 24, () => {
    mouse = !mouse;
    draw();
  });
  const draw = () => {
    surf.classList.toggle("mouse", mouse);
    tag.hidden = !mouse;
    hint.textContent = mouse ? "Trascina: cursore · Tocca: clic" : "Scorri: muoviti · Tocca: OK";
    mouseKey.classList.toggle("on", mouse);
    mouseKey.setAttribute("aria-pressed", String(mouse));
  };
  draw();

  const rs = createRemoteSurface(surf, {
    isMouse: () => mouse,
    getGain: () => cursorGain(store.state?.settings?.sensitivity ?? 5, store.state?.screenWidth ?? 1920),
  });
  // Al bordo il focus non si è spostato: un secondo colpetto dopo quello dello scorrimento.
  const offResult = on("result", (r) => r.cmd === "nav" && r.edge && tickAgain());

  let closeKeyboard = () => {};
  const keyboardKey = h("button", { class: "key", type: "button", "aria-label": "Tastiera", onclick: () => (closeKeyboard = openKeyboard()) }, icon("keyboard", 24));

  const el = h(
    "div",
    { class: "screen remote" },
    h("div", { class: "head" }, status.el, h("button", { class: "round", type: "button", "aria-label": "Impostazioni", onclick: () => go("settings") }, icon("grid", 22))),
    surf,
    h(
      "div",
      { class: "keys big" },
      key("Indietro", "backBig", 26, () => send({ type: "nav", action: "back" }), true),
      key("Home", "home", 26, () => send({ type: "nav", action: "home" }), true),
      key("Play/Pausa", "playPause", 26, () => send({ type: "media", action: "playpause" }), true),
    ),
    h("div", { class: "keys small" }, keyboardKey, mouseKey, key("Volume giù", "volDown", 24, () => volume(-5)), key("Volume su", "volUp", 24, () => volume(5))),
  );
  return {
    el,
    destroy() {
      rs.destroy();
      closeKeyboard();
      closeZoom();
      offZoom();
      status.destroy();
      offResult();
    },
  };
}
