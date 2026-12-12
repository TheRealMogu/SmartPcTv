const $ = (id) => document.getElementById(id);
const grid = $("grid");
const scroller = $("scroller");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// --- Scala: 1920x1080 proporzionale, corretta anche a 4K ---
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  document.documentElement.style.setProperty("--scale", String(s));
}
addEventListener("resize", fit);
fit();

// --- Ora ---
const clock = $("clock");
const fmt = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit" });
const tick = () => { clock.textContent = fmt.format(new Date()); };
tick();
setInterval(tick, 5000);

// --- Griglia ---
let ws = null;
let tiles = []; // { el, name, domain }
let focusedIndex = 0;

const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

function setFocus(i, scroll) {
  if (!tiles[i]) return;
  tiles[focusedIndex]?.el.classList.remove("focused");
  focusedIndex = i;
  const t = tiles[i];
  t.el.classList.add("focused");
  $("focus-name").textContent = t.name;
  $("focus-domain").textContent = t.domain;
  if (scroll) t.el.scrollIntoView({ block: "nearest", behavior: reduceMotion.matches ? "auto" : "smooth" });
}

function makeTile(site) {
  const el = document.createElement("button");
  el.className = "tile";
  el.type = "button";
  const art = document.createElement("div");
  art.className = "art";
  if (site.iconUrl) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = site.iconUrl;
    img.onerror = () => { img.remove(); art.textContent = site.monogram; art.style.background = site.color; };
    art.append(img);
  } else {
    art.textContent = site.monogram;
    art.style.background = site.color;
  }
  const label = document.createElement("div");
  label.className = "label";
  label.textContent = site.name;
  el.append(art, label);
  el.addEventListener("click", () => ws?.readyState === 1 && ws.send(JSON.stringify({ type: "open", id: site.id })));
  return { el, name: site.name, domain: site.domain };
}

function makeAddTile() {
  const el = document.createElement("button");
  el.className = "tile add";
  el.type = "button";
  el.innerHTML = `<div class="art">${PLUS}</div><div class="label">Aggiungi</div>`;
  // Finché non c'è la gestione siti (fase 4) dice dove si fa, invece di non reagire.
  el.addEventListener("click", () => toast("Si aggiunge dal telefono"));
  return { el, name: "Aggiungi sito", domain: "Dal telefono, con Gestisci siti" };
}

function render(sites) {
  const keepId = tiles[focusedIndex]?.id;
  grid.replaceChildren();
  tiles = sites.map((s) => ({ ...makeTile(s), id: s.id }));
  tiles.push(makeAddTile());
  tiles.forEach((t, i) => {
    t.el.addEventListener("mouseenter", () => setFocus(i, true));
    t.el.addEventListener("focus", () => setFocus(i, true));
    grid.append(t.el);
  });
  const again = keepId ? tiles.findIndex((t) => t.id === keepId) : -1;
  focusedIndex = 0;
  setFocus(again >= 0 ? again : 0, false);
}

function setPhone(on) {
  $("phone-dot").classList.toggle("on", on);
  $("phone-text").textContent = on ? "iPhone collegato" : "Nessun telefono collegato";
}

let toastTimer;
function toast(text, ms = 4000) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

// --- WebSocket con riconnessione ---
let retry = 500;
function connect() {
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => { retry = 500; };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "state") {
      render(msg.sites);
      setPhone(msg.phoneConnected);
      // Primo avvio: finché nessun telefono si è collegato, la TV mostra il QR da sola.
      if (!msg.paired && !autoShown) {
        autoShown = true;
        openPairing();
      } else if (msg.phoneConnected && !wasConnected && modalKind === "pairing") {
        closeModal();
        toast("iPhone collegato");
      }
      wasConnected = msg.phoneConnected;
      if (!previewing) applyBackground(msg.background);
    } else if (msg.type === "bg-preview") {
      previewing = true;
      applyBackground(msg.background);
    } else if (msg.type === "bg-preview-end") {
      previewing = false;
      applyBackground(lastBg);
    } else if (msg.type === "pairing-changed") {
      if (modalKind === "pairing" || !autoShown) {
        autoShown = true;
        openPairing();
      }
    } else if (msg.type === "notice") {
      toast(msg.message);
    } else if (msg.type === "error") {
      // Se la ricerca di un sito fallisce, dice anche cosa è stato provato.
      toast(msg.detail ? `${msg.message}. ${msg.detail}` : msg.message, msg.detail ? 9000 : 4000);
    }
  };
  ws.onclose = () => {
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 8000);
  };
}
connect();


// --- Finestre: collegamento telefono, alimentazione, conferme ---
const modal = $("modal");
let modalKind = null;
let autoShown = false;
let wasConnected = false;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function closeModal() {
  modal.hidden = true;
  modal.replaceChildren();
  modalKind = null;
}

function showModal(kind, panel, focusEl) {
  modalKind = kind;
  modal.replaceChildren(panel);
  modal.hidden = false;
  (focusEl ?? panel.querySelector("button"))?.focus();
}

modal.addEventListener("click", (e) => {
  if (e.target === modal) closeModal();
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !modal.hidden) closeModal();
});

async function openPairing() {
  let p;
  try {
    p = await (await fetch("/api/pairing")).json();
  } catch {
    toast("Non riesco a leggere il codice di collegamento");
    return;
  }
  const panel = el("div", "panel");
  panel.append(el("h2", null, "Collega il telefono"));
  panel.append(el("div", "sub", "Il telefono e il mini PC devono essere sulla stessa rete Wi-Fi."));
  const row = el("div", "pairing");
  const qr = el("div", p.qrSvg ? "qr" : "qr empty");
  if (p.qrSvg) {
    // SVG generato dal nostro server: si legge come immagine, senza eseguire nulla.
    const img = document.createElement("img");
    img.alt = "QR code di collegamento";
    img.style.cssText = "width:100%;height:100%;display:block";
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(p.qrSvg);
    qr.append(img);
  } else {
    qr.textContent = "Nessuna rete trovata";
  }
  const steps = el("ol", "steps");
  const li = (html) => {
    const x = el("li");
    for (const part of html) x.append(typeof part === "string" ? document.createTextNode(part) : part);
    return x;
  };
  const b = (t) => el("b", null, t);
  steps.append(
    li(["1. Inquadra il QR con la ", b("fotocamera"), " dell'iPhone."]),
    li(["2. Apri il link e scegli ", b("Condividi, Aggiungi a Home"), "."]),
  );
  if (p.address) {
    const a = el("div");
    a.append(el("div", "sub", "Oppure scrivi nel browser"), el("div", "addr", p.address), el("div", "sub", "e inserisci il codice"), el("div", "code", p.code));
    steps.append(a);
  }
  row.append(qr, steps);
  const actions = el("div", "actions");
  const close = el("button", "btn primary", "Chiudi");
  close.type = "button";
  close.addEventListener("click", closeModal);
  actions.append(close);
  panel.append(row, actions);
  showModal("pairing", panel, close);
}

function confirmPower(action) {
  const text = {
    quit: ["Uscire da Salotto?", "Si chiude solo l'applicazione. Il PC resta acceso.", "Esci", "primary"],
    suspend: ["Sospendere il mini PC?", "Il PC si addormenta. Lo riaccendi dal telefono.", "Sospendi", "primary"],
    poweroff: ["Spegnere il PC?", "Per riaccenderlo serve il tasto fisico.", "Spegni", "danger"],
  }[action];
  const panel = el("div", "panel");
  panel.append(el("h2", null, text[0]), el("div", "sub", text[1]));
  const actions = el("div", "actions");
  const cancel = el("button", "btn", "Annulla");
  const ok = el("button", "btn " + text[3], text[2]);
  cancel.type = ok.type = "button";
  cancel.addEventListener("click", closeModal);
  ok.addEventListener("click", () => {
    if (ws?.readyState === 1) ws.send(JSON.stringify({ type: "power", action }));
    closeModal();
    toast(action === "quit" ? "Chiudo Salotto…" : action === "suspend" ? "Sospendo il PC…" : "Spengo il PC…");
  });
  actions.append(cancel, ok);
  panel.append(actions);
  showModal("confirm", panel, cancel);
}

function openPower() {
  const panel = el("div", "panel");
  panel.append(el("h2", null, "Alimentazione"));
  const menu = el("div", "menu");
  const item = (action, title, desc, danger) => {
    const b = el("button", "item" + (danger ? " danger" : ""));
    b.type = "button";
    b.append(el("span", "t", title), el("span", "d", desc));
    b.addEventListener("click", () => confirmPower(action));
    return b;
  };
  menu.append(
    item("suspend", "Sospendi", "Il PC si addormenta, lo riaccendi dal telefono"),
    item("quit", "Esci da Salotto", "Chiude solo l'applicazione, il PC resta acceso"),
    item("poweroff", "Spegni il PC", "Spegne il computer. Per riaccenderlo serve il tasto fisico", true),
  );
  const actions = el("div", "actions");
  const close = el("button", "btn", "Chiudi");
  close.type = "button";
  close.addEventListener("click", closeModal);
  actions.append(close);
  panel.append(menu, actions);
  showModal("power", panel, menu.firstChild);
}

$("btn-settings").addEventListener("click", openPairing);
$("btn-power").addEventListener("click", openPower);


// --- Sfondo: tinta unita o foto con sfocatura e oscuramento ---
let previewing = false;
let lastBg = null;
function applyBackground(bg) {
  if (!bg) return;
  lastBg = bg;
  const img = $("bg-img");
  const dim = $("bg-dim");
  if (bg.kind === "photo") {
    const url = `/api/background/photo?v=${bg.photoVersion}`;
    if (img.dataset.url !== url) {
      img.dataset.url = url;
      img.style.backgroundImage = `url("${url}")`;
    }
    img.style.display = "block";
    img.style.filter = `blur(${bg.blur}px)`;
    dim.style.opacity = String(bg.dim / 100);
    document.body.style.background = "#000";
  } else {
    img.style.display = "none";
    dim.style.opacity = "0";
    document.body.style.background = bg.color;
  }
}
