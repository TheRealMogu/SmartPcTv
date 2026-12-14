// Overlay "Home / Indietro" iniettato in ogni pagina da Chrome (DevTools,
// Page.addScriptToEvaluateOnNewDocument). Nessuna dipendenza, nessun markup
// testuale: solo API DOM, così non violano CSP né Trusted Types.
// L'origine della home è inserita dal server al posto del segnaposto qui sotto.
(() => {
  // Il binding ha un nome casuale scelto dal server a ogni avvio. Lo script lo prende subito e lo toglie
  // da `window`: gli script del sito, che girano dopo, non lo trovano e non possono usarlo.
  const BINDING = "__BINDING__";
  const call = window[BINDING];
  try { delete window[BINDING]; } catch { /* non cancellabile: resta comunque un nome non indovinabile */ }
  const KEY = Symbol.for("salotto.overlay");
  if (window[KEY]) return;
  if (!/^(https?|data|file):$/.test(location.protocol)) return;
  if (location.origin === "__TV_ORIGIN__") return; // sulla home non serve

  Object.defineProperty(window, KEY, { value: true });

  const EDGE = 6; // px dal bordo superiore
  const HIDE_MS = 3000;

  let host = null;
  let pill = null;
  let buttons = []; // [azione, elemento]
  let visible = false;
  let hovered = false;
  let timer = 0;
  let closing = 0;

  // Un iframe fa da overlay solo se riempie lo schermo (video a schermo intero
  // dentro un player incorporato); gli iframe piccoli (pubblicità) non contano.
  const fillsScreen = () =>
    window.top === window ||
    (innerWidth >= screen.width * 0.9 && innerHeight >= screen.height * 0.9);

  const nav = (action) => {
    try {
      call(action);
    } catch {
      /* binding assente: nessun effetto */
    }
  };

  const CSS = `
    :host { all: initial; }
    .pill {
      position: fixed; inset: auto; top: 5vh; left: 50%; margin: 0;
      transform: translateX(-50%);
      width: max-content; height: auto; max-width: 90vw; overflow: visible;
      box-sizing: border-box; display: none; gap: 12px; padding: 10px;
      background: #1C1C1E; color: #F5F5F7; border: 1px solid #2C2C2E; border-radius: 999px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, .55);
      font: 600 max(18px, 2.4vh)/1 Inter, -apple-system, system-ui, sans-serif;
      opacity: 0; transition: opacity 180ms ease; z-index: 2147483647;
    }
    .pill:popover-open { display: flex; }
    .pill.on { opacity: 1; }
    button {
      all: unset; box-sizing: border-box; display: flex; align-items: center; gap: .5em;
      min-height: max(44px, 6vh); padding: 0 1.1em; border-radius: 999px; cursor: pointer;
      white-space: nowrap;
    }
    button:hover, button.hover, button:focus-visible { background: #2C2C2E; }
    button:focus-visible { outline: 2px solid #F5F5F7; }
    svg { width: 1.2em; height: 1.2em; fill: none; stroke: currentColor; stroke-width: 1.8;
          stroke-linecap: round; stroke-linejoin: round; }
    @media (prefers-reduced-motion: reduce) { .pill { transition: none; } }
  `;

  const SVG = "http://www.w3.org/2000/svg";
  const icon = (d) => {
    const s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", d);
    s.append(p);
    return s;
  };
  const button = (label, d, action) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", label);
    const t = document.createElement("span");
    t.textContent = label;
    b.append(icon(d), t);
    // Tastiera / tecnologie assistive. Il mouse passa dai gestori sulla finestra
    // (più sotto), che coprono anche il fullscreen.
    b.addEventListener("click", (e) => e.isTrusted && nav(action));
    buttons.push([action, b]);
    return b;
  };

  function build() {
    host = document.createElement("salotto-overlay");
    // CSSOM: non è soggetto a style-src come gli attributi style nel markup.
    host.style.setProperty("all", "initial");
    host.style.setProperty("position", "fixed");
    host.style.setProperty("width", "0");
    host.style.setProperty("height", "0");
    const root = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];

    pill = document.createElement("div");
    pill.className = "pill";
    pill.setAttribute("popover", "manual"); // livello superiore: sta sopra anche al fullscreen
    pill.setAttribute("role", "toolbar");
    pill.setAttribute("aria-label", "Salotto");
    pill.append(
      button("Indietro", "M19 12H5M12 19l-7-7 7-7", "back"),
      button("Home", "M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z", "home"),
    );
    root.append(pill);
  }

  const popShow = () => {
    try { pill.showPopover(); } catch { /* già aperto */ }
  };
  const popHide = () => {
    try { pill.hidePopover(); } catch { /* già chiuso */ }
  };

  function arm() {
    clearTimeout(timer);
    if (!hovered) timer = setTimeout(hide, HIDE_MS);
  }

  function show() {
    if (!fillsScreen()) return;
    if (!host) build();
    if (!host.isConnected) document.documentElement.append(host);
    clearTimeout(closing);
    if (!visible) {
      visible = true;
      popShow();
      requestAnimationFrame(() => pill.classList.add("on"));
    }
    arm();
  }

  function hide() {
    if (!visible) return;
    visible = false;
    pill.classList.remove("on");
    clearTimeout(closing);
    closing = setTimeout(popHide, 200);
  }

  // Hit-testing a mano. In HTML fullscreen Chrome rende inerte tutto ciò che sta
  // fuori dall'elemento a schermo intero (un <video> non può contenere figli):
  // la pillola si vede ma i clic andrebbero al video. I gestori sulla finestra
  // in fase di cattura ricevono comunque gli eventi.
  const within = (e, el) => {
    const r = el.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  const buttonAt = (e) => (visible ? buttons.find(([, el]) => within(e, el)) : undefined);

  addEventListener(
    "mousemove",
    (e) => {
      // Eventi sintetici di una pagina (dispatchEvent) non muovono nulla e non mostrano nulla.
      if (!e.isTrusted) return;
      if (e.clientY <= EDGE) show();
      if (!visible) return;
      const over = buttonAt(e);
      for (const [, el] of buttons) el.classList.toggle("hover", !!over && over[1] === el);
      const inside = within(e, pill);
      if (inside !== hovered) {
        hovered = inside;
        if (inside) clearTimeout(timer);
        else arm();
      }
    },
    { capture: true, passive: true },
  );

  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu"]) {
    addEventListener(
      type,
      (e) => {
        if (!e.isTrusted) return; // un clic finto del sito non può chiamare nav() né essere inghiottito
        const hit = buttonAt(e);
        if (!hit) return;
        // Il sito non deve vedere questo clic (niente play/pausa involontari).
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type === "click") nav(hit[0]);
      },
      true,
    );
  }

  // Entrando o uscendo dal fullscreen l'elemento a tutto schermo va in cima al
  // livello superiore: si riapre la pillola per riportarla davanti.
  document.addEventListener("fullscreenchange", () => {
    if (!visible) return;
    popHide();
    popShow();
  });
})();
