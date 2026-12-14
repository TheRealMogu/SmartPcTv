// Piccoli attrezzi per costruire la pagina senza librerie.

/** h("div", {class: "x", onclick: fn, style: {…}}, figli…) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, kids);
  return el;
}

export function append(el, kids) {
  for (const k of kids.flat()) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

const NS = "http://www.w3.org/2000/svg";

/** Icone dai mockup. Ogni voce: un tracciato (stringa) o un elemento {tag, ...attributi}. */
const ICONS = {
  grid: ["M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
  back: ["M19 12H5M12 19l-7-7 7-7"],
  backBig: ["M15 6l-6 6 6 6"],
  playPause: [
    { tag: "path", d: "M5 5l9 7-9 7z", fill: "currentColor", stroke: "none" },
    { tag: "rect", x: 15, y: 5, width: 2.5, height: 14, rx: 1, fill: "currentColor", stroke: "none" },
    { tag: "rect", x: 19, y: 5, width: 2.5, height: 14, rx: 1, fill: "currentColor", stroke: "none" },
  ],
  cursor: ["M5 3l14 7-6 2-2 6z"],
  home: ["M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"],
  keyboard: [{ tag: "rect", x: 3, y: 6, width: 18, height: 12, rx: 2 }, "M7 10h.01M11 10h.01M15 10h.01M7 14h10"],
  volDown: ["M10 5L5 9H2v6h3l5 4zM15 12h6"],
  volUp: ["M10 5L5 9H2v6h3l5 4zM15 12h6M18 9v6"],
  image: [{ tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 }, { tag: "circle", cx: 8.5, cy: 8.5, r: 1.5 }, "M21 15l-5-5L5 21"],
  pad: [{ tag: "rect", x: 3, y: 5, width: 18, height: 14, rx: 3 }, "M9 15h6"],
  system: [{ tag: "rect", x: 2, y: 3, width: 20, height: 14, rx: 2 }, "M8 21h8M12 17v4"],
  chev: ["M9 5l7 7-7 7"],
  phone: [{ tag: "rect", x: 7, y: 2, width: 10, height: 20, rx: 2 }, "M11 18h2"],
  grip: ["M4 7h16M4 12h16M4 17h16"],
  minus: [{ tag: "circle", cx: 12, cy: 12, r: 9 }, "M8 12h8"],
  plus: ["M12 5v14M5 12h14"],
};

export function icon(name, size = 24, cls) {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("width", String(size));
  s.setAttribute("height", String(size));
  s.setAttribute("aria-hidden", "true");
  if (cls) s.setAttribute("class", cls);
  for (const part of ICONS[name]) {
    const e = document.createElementNS(NS, typeof part === "string" ? "path" : part.tag);
    if (typeof part === "string") e.setAttribute("d", part);
    else for (const [k, v] of Object.entries(part)) if (k !== "tag") e.setAttribute(k, String(v));
    s.append(e);
  }
  return s;
}

const $ = (id) => document.getElementById(id);

let toastTimer;
export function toast(text, ms = 2200) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}

/** Foglio di conferma dal basso. Ritorna una promessa: true se confermato. */
export function confirmSheet({ title, text, ok = "Conferma", danger = false }) {
  return new Promise((resolve) => {
    const wrap = $("sheet");
    const onKey = (e) => e.key === "Escape" && done(false);
    const done = (v) => {
      removeEventListener("keydown", onKey);
      wrap.hidden = true;
      wrap.replaceChildren();
      resolve(v);
    };
    addEventListener("keydown", onKey);
    wrap.replaceChildren(
      h(
        "div",
        { class: "sheet", role: "dialog", "aria-modal": "true" },
        h("h3", null, title),
        text ? h("p", null, text) : null,
        h("button", { class: "btn " + (danger ? "danger" : "primary"), onclick: () => done(true) }, ok),
        h("button", { class: "btn", onclick: () => done(false) }, "Annulla"),
      ),
    );
    wrap.onclick = (e) => {
      if (e.target === wrap) done(false);
    };
    wrap.hidden = false;
    wrap.querySelector(".btn:last-child")?.focus(); // Annulla: Invio non conferma per sbaglio
  });
}

/** Dominio leggibile da un indirizzo. */
export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
