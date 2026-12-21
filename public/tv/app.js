import { authFetch, blobUrl, clearToken, ensureLocalToken, getToken } from "/shared/session.js";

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

function plusIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", "M12 5v14M5 12h14");
  svg.append(path);
  return svg;
}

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
    const fallback = () => { img.remove(); art.textContent = site.monogram; art.style.background = site.color; };
    img.onerror = fallback;
    // Le icone stanno dietro al token: si scaricano con l'intestazione e si mostrano come immagine locale.
    blobUrl(site.iconUrl).then((u) => { img.src = u; }, fallback);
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
  const art = document.createElement("div");
  art.className = "art";
  art.append(plusIcon());
  const label = document.createElement("div");
  label.className = "label";
  label.textContent = "Aggiungi";
  el.append(art, label);
  el.addEventListener("click", () => { location.href = "/tv/settings#nuovo"; });
  return { el, name: "Aggiungi sito", domain: "Si apre il modulo nelle impostazioni" };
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

// Indicatore discreto: non è mai un popup. "non collegato" = abbinato ma ora spento o fuori rete.
function setPhone(on, paired) {
  $("phone-dot").classList.toggle("on", on);
  $("phone-text").textContent = on ? "Telefono collegato" : paired > 0 ? "Telefono non collegato" : "Nessun telefono abbinato";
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
let authFails = 0;
async function connect() {
  // Sul PC il server dà il token a "Questo PC" da solo (solo se la richiesta è locale e legittima).
  if (!getToken() && !(await ensureLocalToken())) {
    toast("Non riesco ad abbinare questo PC", 8000);
    setTimeout(connect, 3000);
    return;
  }
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => {
    retry = 500;
    ws.send(JSON.stringify({ type: "auth", token: getToken() }));
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "state") {
      authFails = 0;
      render(msg.sites);
      setPhone(msg.phoneConnected, msg.pairedPhones);
      // Il QR compare da solo quando nessun telefono è collegato (e non l'hai già chiuso).
      // Se poi un telefono si collega, il QR aperto da solo si richiude.
      lastQrPrompt = msg.qrPrompt;
      if (!msg.qrPrompt && autoOpened && modalKind === "pairing") closeModal();
      if (location.hash === "#qr" && modalKind === null && !autoOpened) {
        history.replaceState(null, "", "/tv");
        autoOpened = true;
        openPairing();
      } else if (msg.qrPrompt && modalKind === null && !autoOpened) {
        autoOpened = true;
        openPairing();
      }
      if (!msg.qrPrompt) autoOpened = false;
      if (msg.chromeError && msg.chromeError !== lastChromeError) toast(msg.chromeError, 20000);
      lastChromeError = msg.chromeError || null;
      if (!previewing) applyBackground(msg.background);
    } else if (msg.type === "paired") {
      lastQrPrompt = false; // abbinato: non c'è nulla da "ricordare"
      if (modalKind === "pairing") closeModal();
      toast(`${msg.name || "Telefono"} abbinato`);
    } else if (msg.type === "bg-preview") {
      previewing = true;
      applyBackground(msg.background);
    } else if (msg.type === "bg-preview-end") {
      previewing = false;
      applyBackground(lastBg);
    } else if (msg.type === "pairing-changed") {
      if (modalKind === "pairing") openPairing();
    } else if (msg.type === "notice") {
      toast(msg.message, msg.ms);
    } else if (msg.type === "error") {
      // Se la ricerca di un sito fallisce, dice anche cosa è stato provato.
      toast(msg.detail ? `${msg.message}. ${msg.detail}` : msg.message, msg.detail ? 9000 : 4000);
    }
  };
  ws.onclose = (ev) => {
    if (ev.code === 4401 && authFails++ < 3) {
      clearToken(); // il token non vale più: se ne chiede uno nuovo al server
    }
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 8000);
  };
}
connect();


// --- Finestre: collegamento telefono, alimentazione, conferme ---
const modal = $("modal");
let modalKind = null;
let lastChromeError = null;
let autoOpened = false;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

let pairTimer = 0;
function closeModal() {
  const wasPairing = modalKind === "pairing";
  clearInterval(pairTimer);
  modal.hidden = true;
  modal.replaceChildren();
  modalKind = null;
  // Chiuso a mano: il QR non riappare da solo finché i telefoni abbinati non cambiano.
  if (wasPairing && lastQrPrompt) authFetch("/api/pairing/dismiss", { method: "POST" }).catch(() => {});
}
let lastQrPrompt = false;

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
    const r = await authFetch("/api/pairing", { method: "POST" });
    if (!r.ok) throw new Error(String(r.status));
    p = await r.json();
  } catch {
    toast("Non riesco a creare il QR di collegamento");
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
  const left = el("div", "sub");
  steps.append(left);
  row.append(qr, steps);
  const actions = el("div", "actions");
  const close = el("button", "btn primary", "Chiudi");
  close.type = "button";
  close.addEventListener("click", closeModal);
  actions.append(close);
  panel.append(row, actions);
  showModal("pairing", panel, close);
  // Vale 5 minuti: allo scadere il QR si sostituisce con "Nuovo QR".
  clearInterval(pairTimer);
  const tickLeft = () => {
    const ms = p.expiresAt - Date.now();
    if (ms <= 0) {
      clearInterval(pairTimer);
      qr.replaceChildren(el("div", "expired", "QR scaduto"));
      qr.classList.add("empty");
      left.textContent = "";
      const again = el("button", "btn primary", "Nuovo QR");
      again.type = "button";
      again.addEventListener("click", () => openPairing());
      actions.prepend(again);
      again.focus();
      return;
    }
    const s = Math.ceil(ms / 1000);
    left.textContent = `Valido ancora ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  tickLeft();
  pairTimer = setInterval(tickLeft, 1000);
}

function confirmPower(action) {
  const text = {
    quit: ["Uscire da Salotto?", "Si chiude solo l'applicazione. Il PC resta acceso.", "Esci", "primary"],
    suspend: ["Sospendere il mini PC?", "Il PC si addormenta. Per riaccenderlo serve il tasto fisico.", "Sospendi", "primary"],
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
    item("suspend", "Sospendi", "Il PC si addormenta. Per riaccenderlo serve il tasto fisico"),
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

$("btn-qr").addEventListener("click", () => openPairing());
// Impostazioni a misura di TV (frecce + OK), anche col mouse del PC; il tasto Home torna qui.
$("btn-settings").addEventListener("click", () => { location.href = "/tv/settings"; });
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
      // La foto sta dietro al token: si scarica con l'intestazione.
      blobUrl(url).then((u) => { if (img.dataset.url === url) img.style.backgroundImage = `url("${u}")`; }, () => {});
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
