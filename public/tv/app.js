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
    } else if (msg.type === "notice" || msg.type === "error") {
      toast(msg.message);
    }
  };
  ws.onclose = () => {
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 8000);
  };
}
connect();
