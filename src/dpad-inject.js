// Navigazione a frecce (D-pad) iniettata in ogni pagina da Chrome (DevTools,
// Page.addScriptToEvaluateOnNewDocument), come l'overlay Home/Indietro.
// Una freccia sposta un focus visivo sull'elemento cliccabile più vicino in quella
// direzione; OK dà le coordinate al server, che fa il clic vero (affidabile anche
// sui player). Nessun markup testuale: solo API DOM, così non violano CSP né Trusted Types.
// Segnaposto sostituiti dal server: nome della funzione (non indovinabile) e origine della home TV.
(() => {
  const T = globalThis.__SALOTTO_TEST__;

  // ---- Logica spaziale pura (provata in Node, senza DOM) ----------------------------

  /** Intervalli [a1,a2] e [b1,b2]: distanza (0 se si sovrappongono). */
  const gap = (a1, a2, b1, b2) => (a2 < b1 ? b1 - a2 : b2 < a1 ? a1 - b2 : 0);

  /**
   * Punteggio di `to` rispetto a `from` nella direzione dir (più basso = meglio), oppure null
   * se `to` non sta in quella direzione. Conta soprattutto quanto è vicino lungo la direzione,
   * poi quanto è fuori asse: così "giù" sceglie ciò che sta sotto, non una riga lontana.
   */
  function score(from, to, dir) {
    const fx = (from.left + from.right) / 2, fy = (from.top + from.bottom) / 2;
    const tx = (to.left + to.right) / 2, ty = (to.top + to.bottom) / 2;
    let along, across;
    if (dir === "down") {
      if (ty <= fy + 1 || to.bottom <= from.top + 1) return null;
      along = Math.max(0, to.top - from.bottom);
      across = gap(from.left, from.right, to.left, to.right) || Math.abs(tx - fx) * 0.25;
    } else if (dir === "up") {
      if (ty >= fy - 1 || to.top >= from.bottom - 1) return null;
      along = Math.max(0, from.top - to.bottom);
      across = gap(from.left, from.right, to.left, to.right) || Math.abs(tx - fx) * 0.25;
    } else if (dir === "right") {
      if (tx <= fx + 1 || to.right <= from.left + 1) return null;
      along = Math.max(0, to.left - from.right);
      across = gap(from.top, from.bottom, to.top, to.bottom) || Math.abs(ty - fy) * 0.25;
    } else {
      if (tx >= fx - 1 || to.left >= from.right - 1) return null;
      along = Math.max(0, from.left - to.right);
      across = gap(from.top, from.bottom, to.top, to.bottom) || Math.abs(ty - fy) * 0.25;
    }
    // Il fuori asse pesa il doppio: meglio un elemento un po' più lontano ma in linea.
    return along + 2 * across + Math.hypot(tx - fx, ty - fy) * 0.001;
  }

  /** Il candidato migliore in una direzione (indice in `rects`), o -1. */
  function pick(rects, from, dir) {
    let best = -1, bestScore = Infinity;
    rects.forEach((r, i) => {
      const s = score(from, r, dir);
      if (s !== null && s < bestScore) (bestScore = s), (best = i);
    });
    return best;
  }

  /** Il candidato più vicino a un punto (il centro dell'area visibile). */
  function nearestTo(rects, x, y) {
    let best = -1, bestD = Infinity;
    rects.forEach((r, i) => {
      const cx = Math.min(Math.max(x, r.left), r.right), cy = Math.min(Math.max(y, r.top), r.bottom);
      const d = Math.hypot(cx - x, cy - y) + (cx === x && cy === y ? 0 : 1);
      if (d < bestD) (bestD = d), (best = i);
    });
    return best;
  }

  if (T) {
    T.score = score;
    T.pick = pick;
    T.nearestTo = nearestTo;
    return;
  }

  // ---- Dentro la pagina -------------------------------------------------------------

  if (window.top !== window) return; // solo il documento principale
  if (!/^https?:$/.test(location.protocol)) return;
  const FN = "__DPAD_FN__";
  if (Object.prototype.hasOwnProperty.call(window, FN)) return;
  const TV = location.origin === "__TV_ORIGIN__"; // la home della TV ha già il suo anello di focus

  const MIN_SIDE = 16, MIN_AREA = 400;
  const NATIVE = 'a[href], button, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [onclick]';

  /** `t` è l'elemento stesso, un suo discendente o uno dei suoi antenati (anche attraverso gli shadow DOM). */
  const related = (el, t) => {
    if (el.contains(t) || (el.shadowRoot && el.shadowRoot.contains(t))) return true;
    for (let n = el; n; n = n.parentNode || n.host) if (n === t) return true;
    return false;
  };

  const visibleBox = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < MIN_SIDE || r.height < MIN_SIDE || r.width * r.height < MIN_AREA) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05 || cs.pointerEvents === "none") return null;
    if (el.disabled || el.closest("[inert]") || el.getAttribute("aria-hidden") === "true") return null;
    // Coperto da altro? Si guarda il centro e un secondo punto, se sono nell'area visibile.
    const probes = [[(r.left + r.right) / 2, (r.top + r.bottom) / 2], [r.left + r.width * 0.25, r.top + r.height * 0.25]];
    let seen = false, inside = false;
    for (const [x, y] of probes) {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      inside = true;
      const t = document.elementFromPoint(x, y);
      if (t && related(el, t)) { seen = true; break; }
    }
    if (inside && !seen) return null;
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };

  /** Tutti gli elementi (anche dentro shadow DOM aperti) con il loro cursore, limitati per costo. */
  function* walk(root, depth = 0) {
    for (const el of root.querySelectorAll("*")) {
      yield el;
      if (el.shadowRoot && depth < 4) yield* walk(el.shadowRoot, depth + 1);
    }
  }

  function candidates() {
    const found = new Set();
    let n = 0;
    for (const el of walk(document)) {
      if (++n > 8000) break;
      if (el === host) continue;
      let ok = el.matches(NATIVE);
      if (!ok) {
        // cursor:pointer: solo l'elemento più esterno (il cursore si eredita dai figli)
        const parent = el.parentElement;
        if (getComputedStyle(el).cursor === "pointer" && !(parent && getComputedStyle(parent).cursor === "pointer")) ok = true;
      }
      if (ok) found.add(el);
    }
    const list = [];
    for (const el of found) {
      const box = visibleBox(el);
      if (box) list.push({ el, box });
    }
    // Un contenitore generico che ne contiene un altro cede il posto al più interno.
    return list.filter((c) => c.el.matches("a[href], button, input, select, textarea, summary, [role=button]") || !list.some((o) => o !== c && c.el.contains(o.el)));
  }

  // ---- Anello di focus (sopra tutto, anche in schermo intero) ----------------------

  let host = null, ring = null, cur = null, raf = 0, ignoreMouseUntil = 0;

  const CSS = `
    :host { all: initial; }
    .ring { position: fixed; inset: auto; margin: 0; padding: 0; border: 4px solid #fff; border-radius: 12px; box-sizing: border-box;
      background: transparent; overflow: visible; pointer-events: none; display: none;
      box-shadow: 0 0 0 2px rgba(0,0,0,.75), 0 10px 28px rgba(0,0,0,.5), inset 0 0 0 2px rgba(0,0,0,.45);
      transition: left 90ms ease, top 90ms ease, width 90ms ease, height 90ms ease; z-index: 2147483647; }
    .ring:popover-open { display: block; }
    @media (prefers-reduced-motion: reduce) { .ring { transition: none; } }
  `;

  function build() {
    host = document.createElement("salotto-dpad");
    host.style.setProperty("all", "initial");
    host.style.setProperty("position", "fixed");
    host.style.setProperty("width", "0");
    host.style.setProperty("height", "0");
    const root = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    ring = document.createElement("div");
    ring.className = "ring";
    ring.setAttribute("popover", "manual");
    root.append(ring);
  }

  function place() {
    raf = 0;
    if (!cur) return;
    if (!cur.isConnected) return forget();
    const r = cur.getBoundingClientRect();
    const grow = 4; // leggero ingrandimento
    ring.style.setProperty("left", `${r.left - grow}px`);
    ring.style.setProperty("top", `${r.top - grow}px`);
    ring.style.setProperty("width", `${r.width + grow * 2}px`);
    ring.style.setProperty("height", `${r.height + grow * 2}px`);
    const radius = getComputedStyle(cur).borderRadius;
    ring.style.setProperty("border-radius", radius && radius !== "0px" ? radius : "12px");
    raf = requestAnimationFrame(place); // segue lo scorrimento e i cambi di layout
  }

  function show(el) {
    if (!host) build();
    if (!host.isConnected) document.documentElement.append(host);
    cur = el;
    if (TV) {
      el.focus({ preventScroll: false }); // la home TV disegna da sola il suo focus
      return;
    }
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
    try { ring.showPopover(); } catch { /* già aperto */ }
    cancelAnimationFrame(raf);
    place();
  }

  function forget() {
    cur = null;
    cancelAnimationFrame(raf);
    raf = 0;
    try { ring?.hidePopover(); } catch { /* già chiuso */ }
  }

  // Il bordo sparisce al primo movimento del mouse (quello vero: i nostri clic non contano).
  addEventListener("mousemove", (e) => { if (cur && !TV && e.isTrusted && performance.now() > ignoreMouseUntil) forget(); }, { capture: true, passive: true });
  document.addEventListener("fullscreenchange", () => {
    if (!cur || TV) return;
    try { ring.hidePopover(); ring.showPopover(); } catch { /* niente */ }
  });

  // ---- Comandi ----------------------------------------------------------------------

  function scrollPage(dir) {
    // Scorre il contenitore sotto il centro, se scorrevole; altrimenti la pagina.
    let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    const vertical = dir === "up" || dir === "down";
    while (el && el !== document.documentElement && el !== document.body) {
      const cs = getComputedStyle(el);
      const can = vertical ? /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 4 : /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 4;
      if (can) break;
      el = el.parentElement;
    }
    const target = el && el !== document.documentElement && el !== document.body ? el : window;
    const dx = dir === "left" ? -1 : dir === "right" ? 1 : 0;
    const dy = dir === "up" ? -1 : dir === "down" ? 1 : 0;
    const w = target === window ? innerWidth : target.clientWidth, h = target === window ? innerHeight : target.clientHeight;
    target.scrollBy({ left: dx * w * 0.6, top: dy * h * 0.6, behavior: "auto" });
  }

  // Cursore nascosto dopo qualche secondo fermo (lo chiede il server); ricompare al primo movimento vero del mouse.
  let hideStyle = null;
  function hideCursor(on) {
    if (on && !hideStyle) {
      hideStyle = document.createElement("style");
      hideStyle.textContent = "*, *::before, *::after { cursor: none !important; }";
      (document.head || document.documentElement).append(hideStyle);
    } else if (!on && hideStyle) {
      hideStyle.remove();
      hideStyle = null;
    }
  }
  addEventListener("mousemove", (e) => { if (hideStyle && e.isTrusted) hideCursor(false); }, { capture: true, passive: true });

  function run(cmd) {
    if (cmd === "active") return { active: !!(cur && cur.isConnected) };
    if (cmd === "hidecursor") { hideCursor(true); return { hidden: true }; }
    if (cmd === "showcursor") { hideCursor(false); return { hidden: false }; }
    const list = candidates();
    const boxes = list.map((c) => c.box);
    let curBox = null;
    if (cur && cur.isConnected) {
      const mine = list.find((c) => c.el === cur);
      curBox = mine ? mine.box : null;
    }
    if (!curBox) {
      // Il focus parte dal centro dell'area visibile.
      cur = null;
      if (cmd === "ok" && list.length === 0) return null;
      const i = nearestTo(boxes, innerWidth / 2, innerHeight / 2);
      if (i < 0) {
        if (cmd !== "ok") scrollPage(cmd);
        return { scrolled: true };
      }
      show(list[i].el);
      return { focused: true };
    }
    if (cmd === "ok") {
      const r = cur.getBoundingClientRect();
      ignoreMouseUntil = performance.now() + 600;
      return { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) };
    }
    const i = pick(boxes, curBox, cmd);
    if (i < 0) {
      scrollPage(cmd); // niente in quella direzione: la freccia fa scorrere
      // dopo lo scorrimento il bordo segue l'elemento; se è uscito dallo schermo si riparte dal centro
      return { scrolled: true };
    }
    show(list[i].el);
    return { moved: true };
  }

  Object.defineProperty(window, FN, { value: run, enumerable: false, configurable: false, writable: false });
})();
