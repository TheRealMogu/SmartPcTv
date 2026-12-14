import { h, icon, toast } from "../js/dom.js";
import { go } from "../js/router.js";
import { on, send, sendWait, store } from "../js/net.js";
import { createRemoteSurface } from "../js/remote.js";
import { cursorGain, panelFor, CTX_NAMES, UNDO_MODE } from "../js/surface.js";
import { diffText } from "../js/textdiff.js";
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

const MODE_KEY = "salotto.remoteMode";
const MODES = [["auto", "Auto"], ["trackpad", "Trackpad"], ["frecce", "Frecce"], ["media", "Media"]];
const SPEED_LABEL = { 1: "1×", 1.25: "1,25×", 1.5: "1,5×", 2: "2×" };

const mmss = (t) => {
  const s = Math.max(0, Math.round(t || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : String(m)) + `:${String(x).padStart(2, "0")}`;
};

/** Pulsante che si ripete tenendolo premuto. */
function holdButton(attrs, fire, kids) {
  const b = h("button", { type: "button", ...attrs }, ...kids);
  let hold = 0, rep = 0;
  const stop = () => { clearTimeout(hold); clearInterval(rep); b.classList.remove("pressed"); };
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    b.setPointerCapture?.(e.pointerId);
    b.classList.add("pressed");
    fire();
    hold = setTimeout(() => (rep = setInterval(fire, 110)), 350);
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, stop);
  b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fire(); } });
  return b;
}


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
  const saved = localStorage.getItem(MODE_KEY);
  let mode = MODES.some((m) => m[0] === saved) ? saved : "auto";
  let kbd = false; // pulsante Tastiera: forza il pannello Testo
  let page = { ctx: "pagina", video: null, sw: 1920, sh: 1080 };
  let shown = ""; // pannello attualmente disegnato
  let ctxPrev = null;

  const panelNow = () => panelFor({ mode, ctx: page.ctx, kbd });

  // ---- riga di stato
  const detect = h("div", { class: "detect" });
  const zoomVal = h("span", { class: "zv" }, "100%");
  const zoomBtn = (label, dir, sign) => h("button", { class: "zb", type: "button", "aria-label": label, onclick: () => send({ type: "zoom", dir }) }, sign);
  const zoomBox = h("div", { class: "zoom", hidden: true }, zoomBtn("Riduci zoom", -1, "−"), zoomVal, zoomBtn("Ingrandisci zoom", 1, "+"));
  const drawDetect = () => {
    detect.textContent = mode === "auto" ? `Auto · ${CTX_NAMES[page.ctx]}` : "Modo manuale";
  };

  // ---- riga dei siti
  const quick = h("div", { class: "quick", role: "toolbar", "aria-label": "Siti" });
  const drawQuick = () => {
    const st = store.state;
    const sites = quickSites(st);
    quick.hidden = sites.length === 0;
    quick.replaceChildren(
      ...sites.map((x) =>
        h(
          "button",
          { class: "qk" + (x.id === st?.currentSiteId ? " on" : ""), type: "button", "aria-label": x.name, "aria-current": x.id === st?.currentSiteId ? "true" : null, onclick: () => send({ type: "open", id: x.id }) },
          iconEl(x, "icon q"),
          h("div", { class: "qn" }, x.name),
        ),
      ),
    );
    zoomBox.hidden = !st?.currentSiteId;
    zoomVal.textContent = `${st?.currentZoom ?? 100}%`;
  };

  // ---- superficie
  const surf = h("div", { class: "surf", role: "application", "aria-label": "Superficie del telecomando" }, h("div", { class: "hint" }, "Trascina: cursore · Tocca: clic · Due dita: scorri"));
  const gain = () => cursorGain(store.state?.settings?.sensitivity ?? 5, page.sw);
  const rs = createRemoteSurface(surf, { getPanel: panelNow, getGain: gain, onVolume: (d) => volume(d) });

  // ---- pannelli contestuali
  const panelBox = h("div", { class: "rpanel" });
  const media = (action, extra = {}) => send({ type: "media", action, ...extra });
  const blocked = (c) => !!page.video?.blocked?.includes(c);

  const padPanel = () =>
    h(
      "div",
      { class: "prow", "data-panel": "pad" },
      h("button", { type: "button", class: "pill", onclick: () => send({ type: "click", button: "right" }) }, "Clic destro"),
      holdButton({ class: "pill", "aria-label": "Scorri su" }, () => send({ type: "scroll", dx: 0, dy: -4 }), ["Scorri su"]),
      holdButton({ class: "pill", "aria-label": "Scorri giù" }, () => send({ type: "scroll", dx: 0, dy: 4 }), ["Scorri giù"]),
    );

  const catalogoPanel = () => {
    const dp = createDpad();
    const el = h(
      "div",
      { class: "pcat", "data-panel": "catalogo" },
      h("button", { type: "button", class: "side", onclick: () => { kbd = true; render(); } }, icon("search", 22), h("span", null, "Cerca")),
      dp.el,
      h("button", { type: "button", class: "side", onclick: () => send({ type: "nav", action: "ok" }) }, icon("play", 22), h("span", null, "Riprendi")),
    );
    el.destroy = dp.destroy;
    return el;
  };

  const videoPanel = () => {
    const fill = h("div", { class: "fill" });
    const knob = h("div", { class: "knob" });
    const track = h("div", { class: "track", role: "slider", "aria-label": "Posizione del video" }, fill, knob);
    const elapsed = h("span", null, "0:00");
    const remain = h("span", null, "−0:00");
    const seekAt = (ev) => {
      const r = track.getBoundingClientRect();
      media("seekto", { fraction: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) });
    };
    track.addEventListener("pointerdown", seekAt);
    const btn = (label, ctrl, kids, cls = "vb") =>
      h("button", { type: "button", class: cls, "aria-label": label, "data-ctrl": ctrl, onclick: ctrl === "seek" ? null : () => media(ctrl) }, ...kids);
    const back10 = h("button", { type: "button", class: "vb", "data-ctrl": "seek", "aria-label": "Indietro di 10 secondi", onclick: () => media("seek", { delta: -10 }) }, "−10");
    const fwd10 = h("button", { type: "button", class: "vb", "data-ctrl": "seek", "aria-label": "Avanti di 10 secondi", onclick: () => media("seek", { delta: 10 }) }, "+10");
    const pp = h("button", { type: "button", class: "vb big", "data-ctrl": "playpause", "aria-label": "Play/Pausa", onclick: () => media("playpause") });
    const fsb = btn("Schermo intero", "fullscreen", [icon("fullscreen", 22)]);
    const subs = btn("Sottotitoli", "subs", [icon("subs", 20), h("span", null, "Sottotitoli")], "vb wide");
    const speed = btn("Velocità", "speed", [h("span", { class: "sp" }, "1×")], "vb wide");
    const next = btn("Prossimo", "next", [icon("next", 20), h("span", null, "Prossimo")], "vb wide");
    const el = h(
      "div",
      { class: "pvid", "data-panel": "video" },
      h("div", { class: "prog" }, track, h("div", { class: "times" }, elapsed, remain)),
      h("div", { class: "vrow" }, back10, pp, fwd10, fsb),
      h("div", { class: "vrow" }, subs, speed, next),
    );
    el.update = () => {
      const v = page.video;
      const known = !!v && v.d > 0 && isFinite(v.d);
      const f = known ? Math.min(1, v.t / v.d) : 0;
      fill.style.width = `${f * 100}%`;
      knob.style.left = `${f * 100}%`;
      elapsed.textContent = mmss(v?.t ?? 0);
      remain.textContent = known ? `−${mmss(v.d - v.t)}` : "diretta";
      pp.replaceChildren(icon(v && !v.paused ? "pause" : "play", 30));
      speed.firstChild.textContent = SPEED_LABEL[v?.rate] ?? `${v?.rate ?? 1}×`.replace(".", ",");
      const dis = (node, off) => {
        node.disabled = off;
        node.classList.toggle("off", off);
        node.title = off ? "Questo sito non risponde a questo comando" : "";
      };
      dis(back10, blocked("seek") || !v);
      dis(fwd10, blocked("seek") || !v);
      dis(pp, blocked("playpause") || !v);
      dis(fsb, blocked("fullscreen") || !v);
      dis(subs, blocked("subs") || !v || (v.subsAvailable === false && !v.subsOn));
      dis(speed, blocked("speed") || !v);
      dis(next, blocked("next") || !v);
      subs.classList.toggle("on", !!v?.subsOn);
      track.classList.toggle("off", !known || blocked("seek"));
    };
    el.update();
    return el;
  };

  const testoPanel = () => {
    let sent = "";
    let composing = false;
    const input = h("input", { type: "text", "aria-label": "Testo da scrivere sul PC", placeholder: "Cerca un titolo", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", enterkeyhint: "send" });
    const sync = () => {
      const { del, add } = diffText(sent, input.value);
      for (let i = 0; i < del; i++) send({ type: "key", key: "Backspace" });
      if (add) send({ type: "text", text: add });
      sent = input.value;
    };
    input.addEventListener("compositionstart", () => (composing = true));
    input.addEventListener("compositionend", () => { composing = false; sync(); });
    input.addEventListener("input", () => !composing && sync());
    const enter = () => { sync(); send({ type: "key", key: "Enter" }); input.value = ""; sent = ""; };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); enter(); }
      else if (e.key === "Backspace" && input.value === "") send({ type: "key", key: "Backspace" });
    });
    const clear = () => {
      // Cancella quanto scritto da qui (un Backspace per carattere, almeno uno).
      const n = Math.min(200, Math.max(1, Array.from(input.value).length));
      for (let i = 0; i < n; i++) send({ type: "key", key: "Backspace" });
      input.value = ""; sent = "";
      input.focus();
    };
    const el = h(
      "div",
      { class: "ptxt", "data-panel": "testo" },
      h("label", { class: "tl" }, "Scrivi sul PC mentre digiti"),
      input,
      h("div", { class: "prow" }, h("button", { type: "button", class: "pill", onclick: clear }, "Cancella"), h("button", { type: "button", class: "pill acc", onclick: enter }, "Invio")),
    );
    el.input = input;
    return el;
  };

  let panelEl = null;
  function render() {
    const p = panelNow();
    drawDetect();
    for (const b of seg.children) {
      const on = !kbd && b.dataset.mode === mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    }
    if (p === shown && panelEl) {
      panelEl.update?.();
      return;
    }
    panelEl?.destroy?.();
    shown = p;
    panelEl = { pad: padPanel, catalogo: catalogoPanel, video: videoPanel, testo: testoPanel }[p]();
    panelBox.replaceChildren(panelEl);
    surf.dataset.panel = p;
    if (p === "testo" && kbd) panelEl.input?.focus();
  }

  // ---- selettore dei modi
  function setMode(m) {
    mode = m;
    kbd = false;
    localStorage.setItem(MODE_KEY, m);
    render();
  }
  const seg = h(
    "div",
    { class: "seg", role: "tablist", "aria-label": "Modo" },
    ...MODES.map(([v, label]) => h("button", { class: "seg-b", type: "button", role: "tab", "data-mode": v, onclick: () => setMode(v) }, label)),
  );

  // ---- avviso "Passato a X"
  const rtoast = h("div", { class: "rtoast", hidden: true, role: "status" });
  let rtTimer = 0;
  function announce(prev, next) {
    rtoast.replaceChildren(
      h("span", null, `Passato a ${CTX_NAMES[next]}`),
      h("button", { type: "button", onclick: () => { rtoast.hidden = true; setMode(UNDO_MODE[prev] ?? "trackpad"); } }, "Annulla"),
    );
    rtoast.hidden = false;
    clearTimeout(rtTimer);
    rtTimer = setTimeout(() => (rtoast.hidden = true), 3000);
  }
  const offPage = on("page", (p) => {
    const before = page.ctx;
    page = p;
    if (ctxPrev !== null && before !== p.ctx && mode === "auto" && !kbd) announce(before, p.ctx);
    ctxPrev = p.ctx;
    if (p.ctx !== "testo" && kbd) { /* la tastiera forzata resta finché non si sceglie un modo */ }
    render();
  });

  drawQuick();
  const offState = on("state", () => drawQuick());
  render();

  const el = h(
    "div",
    { class: "screen remote" },
    h("div", { class: "head" }, h("div", { class: "stat" }, status.el, detect), zoomBox, h("button", { class: "round", "aria-label": "Impostazioni", onclick: () => go("settings") }, icon("grid", 22))),
    quick,
    surf,
    rtoast,
    panelBox,
    seg,
    h(
      "div",
      { class: "bar" },
      barButton("Indietro", "back", () => send({ type: "nav", action: "back" })),
      barButton("Home", "home", () => send({ type: "nav", action: "home" })),
      barButton("Tastiera", "keyboard", () => { kbd = true; render(); }, true),
      barButton("Vol −", "volDown", () => volume(-5)),
      barButton("Vol +", "volUp", () => volume(5)),
    ),
  );
  return {
    el,
    destroy() {
      rs.destroy();
      panelEl?.destroy?.();
      status.destroy();
      offState();
      offPage();
      clearTimeout(rtTimer);
    },
  };
}
