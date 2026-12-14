// Navigazione a frecce iniettata in ogni pagina da Chrome (DevTools,
// Page.addScriptToEvaluateOnNewDocument), come l'overlay Home/Indietro.
// Una freccia sposta un focus visivo sull'elemento cliccabile più vicino in quella
// direzione; OK dà le coordinate al server, che fa il clic vero (affidabile anche
// sui player). Non scorre mai la pagina da sola: se l'elemento è fuori schermo porta in vista
// l'elemento. L'esito dice se il focus si è spostato davvero ("moved"), se in quella direzione non
// c'è nulla ("edge") o se nella pagina non c'è niente di cliccabile ("none"). Nessun markup testuale: solo API DOM, così non violano CSP né Trusted Types.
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
    // Fuori linea conta solo ciò che sta davvero oltre: di lato senza sovrapporsi affatto, sopra e sotto al massimo per metà.
    // Così "sinistra" non sale alle schede sopra la riga e "giù" non passa al vicino un po' più alto.
    const side = dir === "left" || dir === "right";
    const off = side ? gap(from.top, from.bottom, to.top, to.bottom) : gap(from.left, from.right, to.left, to.right);
    if (off > 0) {
      const shared = side ? Math.min(from.right, to.right) - Math.max(from.left, to.left) : Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top);
      if (shared > (side ? 2 : Math.min(from.bottom - from.top, to.bottom - to.top) / 2)) return null;
      // A fine riga non si salta in una card fuori schermo di un'altra riga: è il bordo.
      if (side && to.need) return null;
    }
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

  /** I candidati in una direzione, dal migliore al peggiore (indici in `rects`). */
  function rank(rects, from, dir) {
    return rects
      .map((r, i) => ({ i, s: score(from, r, dir) }))
      .filter((c) => c.s !== null)
      .sort((a, b) => a.s - b.s)
      .map((c) => c.i);
  }

  /** Il candidato migliore in una direzione (indice in `rects`), o -1. */
  const pick = (rects, from, dir) => rank(rects, from, dir)[0] ?? -1;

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
    T.rank = rank;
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

  /** Genitore nell'albero composto (attraverso slot e shadow DOM). */
  const up = (n) => n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null;

  /** Elemento più interno sotto un punto, anche dentro gli shadow DOM aperti. */
  const hit = (x, y) => {
    let t = document.elementFromPoint(x, y);
    while (t && t.shadowRoot) {
      const inner = t.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === t) break;
      t = inner;
    }
    return t;
  };
  const within = (t, el) => {
    for (let n = t; n; n = up(n)) if (n === el) return true;
    return false;
  };
  const inView = (x, y) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;

  /** Coperto da una barra fissa (intestazione, avviso in basso) e non da una finestra: basta portarlo in vista. */
  const underBar = (t) => {
    for (let n = t; n; n = up(n)) {
      const pos = getComputedStyle(n).position;
      if (pos !== "fixed" && pos !== "sticky") continue;
      const r = n.getBoundingClientRect();
      return r.height < innerHeight * 0.4 || r.width < innerWidth * 0.4;
    }
    return false;
  };

  /**
   * Un elemento che adesso non si vede si può portare in vista scorrendo? Ritorna su quali assi, o null.
   * Esclude ciò che resta nascosto comunque: menu chiusi, "salta al contenuto" a sinistra di tutto, pannelli fissi fuori schermo.
   */
  function reach(el, r) {
    let x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    const need = { x: false, y: false };
    let fixed = false;
    for (let n = el; n && n !== document.documentElement && n !== document.body; n = up(n)) {
      const cs = getComputedStyle(n);
      if (n !== el && (cs.overflowX !== "visible" || cs.overflowY !== "visible")) {
        const p = n.getBoundingClientRect();
        const offX = x < p.left || x > p.right, offY = y < p.top || y > p.bottom;
        if ((offX || offY) && (p.width < 40 || p.height < 40)) return null;
        if (offX) {
          const at = x - p.left + n.scrollLeft;
          if (cs.overflowX === "clip" || n.scrollWidth <= n.clientWidth + 4 || (cs.direction !== "rtl" && (at < 0 || at > n.scrollWidth))) return null;
          need.x = true;
          x = Math.min(Math.max(x, p.left), p.right);
        }
        if (offY) {
          const at = y - p.top + n.scrollTop;
          if (cs.overflowY === "clip" || n.scrollHeight <= n.clientHeight + 4 || at < 0 || at > n.scrollHeight) return null;
          need.y = true;
          y = Math.min(Math.max(y, p.top), p.bottom);
        }
      }
      if (cs.position === "fixed") { fixed = true; break; }
    }
    if (inView(x, y)) {
      if (need.x || need.y) return need;
      return !fixed && underBar(hit(x, y)) ? { x: false, y: true } : null;
    }
    if (fixed) return null;
    const root = document.scrollingElement || document.documentElement;
    const locked = (axis) => [document.documentElement, document.body].some((n) => n && /hidden|clip/.test(getComputedStyle(n)[axis]));
    if (x < 0 || x >= innerWidth) {
      const at = x + root.scrollLeft;
      if (locked("overflowX") || (getComputedStyle(root).direction !== "rtl" && (at < 0 || at > root.scrollWidth))) return null;
      need.x = true;
    }
    if (y < 0 || y >= innerHeight) {
      const at = y + root.scrollTop;
      if (locked("overflowY") || at < 0 || at > root.scrollHeight) return null;
      need.y = true;
    }
    return need;
  }

  /**
   * Dove sta un elemento: { box, x, y } se si vede (x, y = un punto in cui un clic lo prende davvero),
   * { box, need } se va portato in vista, null se non si può raggiungere.
   */
  const locate = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < MIN_SIDE || r.height < MIN_SIDE || r.width * r.height < MIN_AREA) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05 || cs.pointerEvents === "none") return null;
    if (el.disabled || el.closest("[inert]") || el.getAttribute("aria-hidden") === "true") return null;
    const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (const f of [0.5, 0.25, 0.75]) {
      const x = r.left + r.width * f, y = r.top + r.height * f;
      if (inView(x, y) && within(hit(x, y), el)) return { box, x, y };
    }
    const need = reach(el, r);
    return need && { box, need };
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
      const at = locate(el);
      if (at) list.push({ el, ...at });
    }
    // Un contenitore generico che ne contiene un altro cede il posto al più interno.
    return list.filter((c) => c.el.matches("a[href], button, input, select, textarea, summary, [role=button]") || !list.some((o) => o !== c && c.el.contains(o.el)));
  }

  // ---- Anello di focus (sopra tutto, anche in schermo intero) ----------------------

  let host = null, ring = null, cur = null, lastBox = null, raf = 0, ignoreMouseUntil = 0;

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
    if (!cur.isConnected) {
      const keep = lastBox; // il sito ha ridisegnato la griglia: la prossima freccia riparte da qui
      forget();
      lastBox = keep;
      return;
    }
    const r = cur.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return forget(); // nascosto dal sito (cambio di pagina senza ricaricare)
    lastBox = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    const grow = 4; // leggero ingrandimento
    ring.style.setProperty("left", `${r.left - grow}px`);
    ring.style.setProperty("top", `${r.top - grow}px`);
    ring.style.setProperty("width", `${r.width + grow * 2}px`);
    ring.style.setProperty("height", `${r.height + grow * 2}px`);
    const radius = getComputedStyle(cur).borderRadius;
    ring.style.setProperty("border-radius", radius && radius !== "0px" ? radius : "12px");
    raf = requestAnimationFrame(place); // segue lo scorrimento e i cambi di layout
  }

  /** Mette il focus su un candidato, portando in vista l'elemento se serve. true solo se il focus è davvero lì e si vede. */
  function show(c) {
    const { el } = c;
    if (!host) build();
    if (!host.isConnected) document.documentElement.append(host);
    if (TV) {
      el.focus({ preventScroll: false }); // la home TV disegna da sola il suo focus
      if (document.activeElement !== el) return false;
      cur = el;
      return true;
    }
    el.scrollIntoView({ block: c.need?.y ? "center" : "nearest", inline: c.need?.x ? "center" : "nearest", behavior: "instant" });
    const at = locate(el);
    if (!at || at.need) return false; // resta coperto (per esempio da una finestra aperta): non è uno spostamento
    cur = el;
    try { ring.showPopover(); } catch { /* già aperto */ }
    cancelAnimationFrame(raf);
    place();
    return true;
  }

  function forget() {
    cur = null;
    lastBox = null;
    cancelAnimationFrame(raf);
    raf = 0;
    try { ring?.hidePopover(); } catch { /* già chiuso */ }
  }

  // Il bordo sparisce al primo movimento del mouse (quello vero: i nostri clic non contano).
  addEventListener("mousemove", (e) => { if (cur && !TV && e.isTrusted && performance.now() > ignoreMouseUntil) forget(); }, { capture: true, passive: true });
  const isPlayer = (el) => !!el && (el.matches("video, iframe") || !!el.querySelector("video, iframe"));
  document.addEventListener("fullscreenchange", () => {
    if (!cur || TV) return;
    if (isPlayer(document.fullscreenElement)) return forget(); // a schermo intero le frecce vanno al player
    try { ring.hidePopover(); ring.showPopover(); } catch { /* niente */ }
  });
  // Parte un film grande (non un'anteprima muta): l'anello non resta sopra l'immagine.
  document.addEventListener("playing", (e) => {
    const v = e.target;
    if (!cur || TV || !(v instanceof HTMLVideoElement) || v.muted) return;
    const r = v.getBoundingClientRect();
    if (r.width * r.height >= innerWidth * innerHeight * 0.5) forget();
  }, true);

  // ---- Comandi ----------------------------------------------------------------------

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
  addEventListener("mousemove", (e) => { if (hideStyle && e.isTrusted && performance.now() > ignoreMouseUntil) hideCursor(false); }, { capture: true, passive: true });

  function run(cmd) {
    if (cmd === "active") return { active: !!(cur && cur.isConnected) };
    if (cmd === "hidecursor") { hideCursor(true); return { hidden: true }; }
    if (cmd === "showcursor") { hideCursor(false); return { hidden: false }; }
    if (cmd === "forget") { forget(); return { active: false }; }
    if (cmd === "ok") return ok();
    return move(cmd);
  }

  /** Nessun focus ancora: si parte dall'elemento più vicino al centro, meglio se già in vista. */
  function first(list) {
    const visible = list.filter((c) => !c.need);
    for (const group of [visible, list]) {
      const i = nearestTo(group.map((c) => c.box), innerWidth / 2, innerHeight / 2);
      if (i >= 0 && show(group[i])) return { focused: true };
    }
    return list.length ? { edge: true } : { none: true };
  }

  function move(dir) {
    const list = candidates();
    if (list.length === 0) return { none: true };
    if (TV && list.some((c) => c.el === document.activeElement)) cur = document.activeElement;
    const mine = cur && cur.isConnected ? list.find((c) => c.el === cur) : null;
    const from = mine ? mine.box : cur && cur.isConnected ? null : lastBox;
    if (!from) {
      cur = null;
      return first(list);
    }
    const before = cur;
    const others = list.filter((c) => c.el !== before);
    let tried = false;
    for (const i of rank(others.map((c) => ({ ...c.box, need: !!c.need })), from, dir).slice(0, 4)) {
      if (show(others[i])) return { moved: true };
      tried = true;
    }
    // Nessuno spostamento: se un tentativo ha fatto scorrere qualcosa, si torna all'elemento di prima.
    if (tried && mine) show(mine);
    return { edge: true };
  }

  function ok() {
    // Sulla home TV il focus è quello della pagina (per esempio "Chiudi" appena aperta una finestra): vale subito.
    if (TV && document.activeElement && document.activeElement !== document.body) cur = document.activeElement;
    if (!(cur && cur.isConnected)) {
      cur = null;
      return first(candidates());
    }
    let at = locate(cur);
    if (at && at.need) at = show({ el: cur, ...at }) ? locate(cur) : null;
    if (!at || at.need) {
      forget(); // sparito o coperto: si riparte da ciò che si vede
      return first(candidates());
    }
    ignoreMouseUntil = performance.now() + 600;
    return { x: Math.round(at.x), y: Math.round(at.y) };
  }

  Object.defineProperty(window, FN, { value: run, enumerable: false, configurable: false, writable: false });
})();
