// Impostazioni a misura di TV: frecce + OK + Indietro (telecomando o tastiera), focus sempre visibile,
// mouse come sempre. Modo TV (1920x1080, testo grande) o Compatto (più denso, a tutta finestra).
import { authFetch, blobUrl, clearToken, ensureLocalToken, getToken } from "/shared/session.js";
import { preparePhoto } from "/shared/photo.js";

const $ = (id) => document.getElementById(id);
const MODE_KEY = "salotto.tvMode";
const NS = "http://www.w3.org/2000/svg";

// ------------------------------------------------------------------ modo e scala
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  document.documentElement.style.setProperty("--scale", String(s));
}
addEventListener("resize", fit);
fit();
function setMode(m) {
  document.body.classList.toggle("tv", m !== "compact");
  document.body.classList.toggle("compact", m === "compact");
  const btn = $("btn-mode");
  btn.textContent = m === "compact" ? "Modo TV" : "Modo compatto";
  btn.setAttribute("aria-pressed", String(m === "compact"));
  localStorage.setItem(MODE_KEY, m);
}
setMode(localStorage.getItem(MODE_KEY) === "compact" ? "compact" : "tv");
$("btn-mode").addEventListener("click", () => setMode(document.body.classList.contains("compact") ? "tv" : "compact"));
$("btn-home").addEventListener("click", () => { location.href = "/tv"; });

// ------------------------------------------------------------------ attrezzi
const h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
};
const svg = (d) => {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", d);
  s.append(p);
  return s;
};
let toastTimer;
function toast(t, ms = 3000) {
  const el = $("toast");
  el.textContent = t;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}
async function api(path, { method = "GET", json, body, headers } = {}) {
  const hd = { ...(headers ?? {}) };
  if (json !== undefined) hd["Content-Type"] = "application/json";
  const r = await authFetch(path, { method, headers: hd, body: json !== undefined ? JSON.stringify(json) : body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { data });
  return data;
}

// ------------------------------------------------------------------ stato dal server (WebSocket)
let state = null;
let ws = null;
let retry = 500;
const pending = new Map();
async function connect() {
  if (!getToken() && !(await ensureLocalToken())) return setTimeout(connect, 3000);
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => { retry = 500; ws.send(JSON.stringify({ type: "auth", token: getToken() })); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "state") {
      state = m;
      $("phone-dot").classList.toggle("on", m.phoneConnected);
      $("phone-text").textContent = m.phoneConnected ? "Telefono collegato" : m.pairedPhones > 0 ? "Telefono non collegato" : "Nessun telefono abbinato";
      onState();
    } else if (m.type === "notice") {
      toast(m.message, m.ms);
    } else if (m.type === "result") {
      pending.get(m.cmd)?.(m);
      pending.delete(m.cmd);
    }
  };
  ws.onclose = (ev) => {
    if (ev.code === 4401) clearToken();
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 8000);
  };
}
connect();
const wsSend = (msg) => (ws?.readyState === 1 ? (ws.send(JSON.stringify(msg)), true) : false);
const wsAsk = (msg) => new Promise((res) => { pending.set(msg.type, res); if (!wsSend(msg)) res({ ok: false }); setTimeout(() => res({ ok: false }), 4000); });

// ------------------------------------------------------------------ navigazione con le frecce
/** Rende un elemento raggiungibile con le frecce: zona (head, nav, pane, modal) e riga (verticale). */
const nav = (el, zone, line) => { el.dataset.zone = zone; el.dataset.line = String(line); el.dataset.f = "1"; return el; };
const zoneItems = (zone) => [...document.querySelectorAll(`[data-zone="${zone}"]`)].filter((e) => !e.disabled && e.offsetParent !== null);
const activeZone = () => (!$("modal").hidden ? "modal" : null);
const zoneOf = (el) => el?.dataset?.zone ?? null;
function lines(zone) {
  const map = new Map();
  for (const e of zoneItems(zone)) {
    const k = Number(e.dataset.line);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(e);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
const focusEl = (e) => { e?.focus({ preventScroll: false }); e?.scrollIntoView({ block: "nearest" }); };
const curNav = () => zoneItems("nav").find((e) => e.classList.contains("cur")) ?? zoneItems("nav")[0];

function move(dir) {
  const a = document.activeElement;
  let zone = activeZone() ?? zoneOf(a);
  if (!zone || !a?.dataset?.f) return focusEl(zoneItems("nav")[0] ?? zoneItems("head")[0]);
  const ls = lines(zone);
  const li = ls.findIndex((l) => l.includes(a));
  const ci = li >= 0 ? ls[li].indexOf(a) : 0;
  if (dir === "down" || dir === "up") {
    const nli = li + (dir === "down" ? 1 : -1);
    if (ls[nli]) return focusEl(ls[nli][Math.min(ci, ls[nli].length - 1)]);
    if (zone === "head" && dir === "down") return focusEl(curNav());
if (location.hash === "#nuovo") { history.replaceState(null, "", "/tv/settings"); void editSite(null); }
    if ((zone === "nav" || zone === "pane") && dir === "up") return focusEl(zoneItems("head")[0]);
    return;
  }
  const nci = ci + (dir === "right" ? 1 : -1);
  if (ls[li]?.[nci]) return focusEl(ls[li][nci]);
  if (zone === "nav" && dir === "right") return focusEl(zoneItems("pane")[0]);
  if (zone === "pane" && dir === "left") return focusEl(curNav());
if (location.hash === "#nuovo") { history.replaceState(null, "", "/tv/settings"); void editSite(null); }
}
function back() {
  if (!$("modal").hidden) return closeModal();
  const z = zoneOf(document.activeElement);
  if (z === "pane") return focusEl(curNav());
if (location.hash === "#nuovo") { history.replaceState(null, "", "/tv/settings"); void editSite(null); }
  if (z === "nav" || z === "head" || !z) location.href = "/tv";
}

let holdTimer = 0;
let holdFired = false;
let movingId = null; // riordino: id del sito che si sta spostando
addEventListener("keydown", (e) => {
  const a = document.activeElement;
  const typing = a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA");
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const dirs = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  if (dirs[e.key]) {
    if (typing && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return; // il cursore nel testo
    e.preventDefault();
    if (movingId && (e.key === "ArrowUp" || e.key === "ArrowDown")) return void reorder(e.key === "ArrowUp" ? -1 : 1);
    return move(dirs[e.key]);
  }
  if (e.key === "Escape" || (e.key === "Backspace" && !typing)) {
    e.preventDefault();
    if (movingId) return void endMove();
    if (typing && e.key === "Escape") { a.blur(); return back(); }
    return back();
  }
  if (e.key === "Enter") {
    if (a?.tagName === "TEXTAREA") return;
    if (typing) { e.preventDefault(); return move("down"); }
    if (movingId) { e.preventDefault(); return void endMove(); }
    // Tenere premuto OK su un sito: riordino.
    if (a?.dataset?.site && !e.repeat) {
      holdFired = false;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => { holdFired = true; startMove(a.dataset.site); }, 700);
    }
    if (a?.dataset?.site) e.preventDefault(); // il clic lo decide keyup
    return;
  }
});
addEventListener("keyup", (e) => {
  if (e.key !== "Enter") return;
  clearTimeout(holdTimer);
  const a = document.activeElement;
  if (a?.dataset?.site && !holdFired && !movingId) a.click();
  holdFired = false;
});

// ------------------------------------------------------------------ finestre
const modal = $("modal");
let lastFocus = null;
function openModal(sheet, first) {
  lastFocus = document.activeElement;
  modal.replaceChildren(sheet);
  modal.hidden = false;
  focusEl(first ?? zoneItems("modal")[0]);
}
function closeModal() {
  modal.hidden = true;
  modal.replaceChildren();
  if (lastFocus && document.contains(lastFocus)) focusEl(lastFocus);
}
modal.addEventListener("click", (e) => e.target === modal && closeModal());
function confirmBox(title, text, okLabel, danger) {
  return new Promise((resolve) => {
    const cancel = nav(h("button", { class: "btn", type: "button", onclick: () => { closeModal(); resolve(false); } }, "Annulla"), "modal", 1);
    const ok = nav(h("button", { class: "btn " + (danger ? "danger" : "primary"), type: "button", onclick: () => { closeModal(); resolve(true); } }, okLabel), "modal", 1);
    openModal(h("div", { class: "sheet", role: "dialog", "aria-label": title }, h("h3", null, title), h("div", { class: "note" }, text), h("div", { class: "acts" }, cancel, ok)), cancel);
  });
}

// ------------------------------------------------------------------ sezioni
const SECTIONS = [
  ["siti", "I miei siti", "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
  ["sfondo", "Sfondo", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM21 15l-5-5L5 21"],
  ["telefoni", "Telecomando e telefoni", "M9 2h6a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2"],
  ["audio", "Audio", "M10 5L5 9H2v6h3l5 4zM15 9a4 4 0 0 1 0 6"],
  ["sistema", "Sistema", "M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4"],
];
let section = "siti";
let line = 0;
const L = () => line++;
const pane = $("pane");

function drawNav() {
  const navEl = $("nav");
  const hadFocus = navEl.contains(document.activeElement);
  queueMicrotask(() => hadFocus && focusEl(curNav()));
  navEl.replaceChildren(
    ...SECTIONS.map(([id, label, d], i) =>
      nav(h("button", { class: "navi" + (id === section ? " cur" : ""), type: "button", "aria-current": id === section ? "page" : null, onclick: () => show(id) }, h("span", { class: "ic" }, svg(d)), label), "nav", i),
    ),
  );
}
function titleBar(title, sub) {
  return h("div", { class: "ptitle" }, h("h2", null, title), sub ? h("div", { class: "sub" }, sub) : null);
}
const row = (attrs, ...kids) => h("button", { class: "row", type: "button", ...attrs }, ...kids);
const two = (t, d) => h("div", { class: "grow" }, h("div", { class: "t" }, t), d ? h("div", { class: "d" }, d) : null);

async function show(id, keepFocusKey) {
  section = id;
  line = 0;
  drawNav();
  const body = await { siti: paneSites, sfondo: paneBackground, telefoni: panePhones, audio: paneAudio, sistema: paneSystem }[id]();
  pane.replaceChildren(...body);
  if (keepFocusKey) {
    const k = document.querySelector(`[data-key="${CSS.escape(keepFocusKey)}"]`);
    if (k) focusEl(k);
  }
}
/** Stato nuovo dal server: si ridisegna la sezione se nessuno sta scrivendo. */
function onState() {
  if (!$("modal").hidden || movingId) return;
  const a = document.activeElement;
  if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
  if (["siti", "telefoni", "sistema"].includes(section)) void show(section, a?.dataset?.key);
}

// -- I miei siti
function siteRow(s) {
  const art = h("div", { class: "mono", style: `background:${s.color}` }, s.monogram);
  if (s.iconUrl) blobUrl(s.iconUrl).then((u) => { art.textContent = ""; art.append(h("img", { src: u, alt: "" })); art.style.background = "#fff"; }, () => {});
  const b = row({ "data-site": s.id, "data-key": `site:${s.id}`, class: "row" + (movingId === s.id ? " moving" : ""), onclick: () => editSite(s.id) }, art, two(s.name, s.domain), s.dynamic ? h("span", { class: "badge" }, "Dominio dinamico") : null);
  return nav(b, "pane", L());
}
async function paneSites() {
  const sites = state?.sites ?? (await api("/api/sites").catch(() => []));
  let detail = {};
  try { detail = Object.fromEntries((await Promise.all(sites.map((s) => api(`/api/sites/${s.id}`).catch(() => null)))).filter(Boolean).map((d) => [d.id, d])); } catch { /* si mostrano senza badge */ }
  const add = nav(h("button", { class: "btn primary", type: "button", "data-key": "add", onclick: () => editSite(null) }, "Aggiungi sito"), "pane", L());
  const head = h("div", { class: "ptitle" }, h("h2", null, "I miei siti"), h("div", { class: "sub" }, `${sites.length} ${sites.length === 1 ? "sito" : "siti"} · tieni premuto OK per riordinare`));
  const list = h("div", { class: "list" }, h("div", null, add), ...sites.map((s) => siteRow({ ...s, dynamic: detail[s.id]?.dynamic })));
  if (!sites.length) list.append(h("div", { class: "note" }, "Nessun sito. Usa «Aggiungi sito»."));
  return [head, list];
}
const SITE_ORDER = () => (state?.sites ?? []).map((s) => s.id);
function startMove(id) { movingId = id; toast("Su e giù per spostare · OK per finire"); void show("siti", `site:${id}`); }
async function reorder(delta) {
  const ids = SITE_ORDER();
  const i = ids.indexOf(movingId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  if (state) state.sites = ids.map((x) => state.sites.find((s) => s.id === x));
  await show("siti", `site:${movingId}`);
  await api("/api/sites-order", { method: "PUT", json: { ids } }).catch((e) => toast(e.message));
}
function endMove() { const id = movingId; movingId = null; void show("siti", `site:${id}`); }

async function editSite(id) {
  let d = { name: "", url: "", dynamic: false, signature: "", domainPattern: "", fallbackUrls: [], referencePages: [] };
  if (id) d = await api(`/api/sites/${id}`).catch(() => d);
  const name = nav(h("input", { type: "text", value: d.name, "aria-label": "Nome", autocomplete: "off" }), "modal", 0);
  const url = nav(h("input", { type: "text", value: d.url, "aria-label": "Indirizzo", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "indirizzo del sito" }), "modal", 1);
  let dyn = !!d.dynamic;
  const dynBox = h("div", { class: "sheet-dyn", style: "display:flex;flex-direction:column;gap:10px" });
  const sw = nav(h("button", { class: "row", type: "button", role: "switch", "aria-checked": String(dyn), onclick: () => { dyn = !dyn; paint(); } }, two("Dominio dinamico", "Il sito cambia indirizzo: lo si ritrova da una firma"), h("span", { class: "switch" + (dyn ? " on" : "") })), "modal", 2);
  const sig = nav(h("input", { type: "text", value: d.signature, "aria-label": "Firma", placeholder: "parole che compaiono nel sito", autocomplete: "off" }), "modal", 3);
  const pat = nav(h("input", { type: "text", value: d.domainPattern, "aria-label": "Schema dei domini", placeholder: "espressione regolare (facoltativa)", autocomplete: "off" }), "modal", 4);
  const fb = nav(h("textarea", { "aria-label": "Indirizzi di riserva", placeholder: "indirizzi di riserva, uno per riga" }, (d.fallbackUrls ?? []).join("\n")), "modal", 5);
  const refs = nav(h("textarea", { "aria-label": "Pagine di riferimento", placeholder: "pagine di riferimento, una per riga (facoltativo)" }, (d.referencePages ?? []).join("\n")), "modal", 6);
  const paint = () => {
    sw.setAttribute("aria-checked", String(dyn));
    sw.querySelector(".switch").classList.toggle("on", dyn);
    for (const e of [sig, pat, fb, refs]) e.hidden = !dyn;
  };
  paint();
  const save = nav(h("button", { class: "btn primary", type: "button", onclick: submit }, id ? "Salva" : "Aggiungi"), "modal", 7);
  const cancel = nav(h("button", { class: "btn", type: "button", onclick: closeModal }, "Annulla"), "modal", 7);
  const acts = [];
  if (id) {
    const ids = SITE_ORDER();
    const pos = ids.indexOf(id);
    const mv = (delta, label) => nav(h("button", { class: "btn", type: "button", disabled: pos + delta < 0 || pos + delta >= ids.length, onclick: async () => { const j = pos + delta; [ids[pos], ids[j]] = [ids[j], ids[pos]]; await api("/api/sites-order", { method: "PUT", json: { ids } }).catch((e) => toast(e.message)); closeModal(); toast("Spostato"); } }, label), "modal", 8);
    acts.push(mv(-1, "Sposta su"), mv(1, "Sposta giù"));
    acts.push(nav(h("button", { class: "btn danger", type: "button", onclick: async () => { if (await confirmBox("Eliminare il sito?", `«${d.name}» sparisce dall'elenco.`, "Elimina", true)) { await api(`/api/sites/${id}`, { method: "DELETE" }).catch((e) => toast(e.message)); closeModal(); toast("Sito eliminato"); } } }, "Elimina"), "modal", 8));
  }
  async function submit() {
    const lines = (t) => t.value.split("\n").map((x) => x.trim()).filter(Boolean);
    const body = { name: name.value, url: url.value, dynamic: dyn, signature: dyn ? sig.value : "", domainPattern: dyn ? pat.value : "", fallbackUrls: dyn ? lines(fb) : [], referencePages: dyn ? lines(refs) : [] };
    try {
      await api(id ? `/api/sites/${id}` : "/api/sites", { method: id ? "PUT" : "POST", json: body });
      closeModal();
      toast(id ? "Salvato" : "Sito aggiunto");
    } catch (e) { toast(e.message, 5000); }
  }
  openModal(h("div", { class: "sheet", role: "dialog", "aria-label": id ? "Modifica sito" : "Nuovo sito" }, h("h3", null, id ? "Modifica sito" : "Nuovo sito"), h("label", { class: "field" }, "Nome", name), h("label", { class: "field" }, "Indirizzo", url), sw, dynBox, sig, pat, fb, refs, h("div", { class: "acts" }, ...acts), h("div", { class: "acts" }, cancel, save)), name);
}

// -- Sfondo
const TINTS = [["#0B0B0D", "Nero"], ["#14161B", "Grafite"], ["#101A2B", "Notte blu"], ["#1A1226", "Viola scuro"], ["#0F1F1A", "Verde scuro"], ["#241513", "Bordeaux"]];
async function saveBg(patch) {
  const bg = { ...(state?.background ?? {}), ...patch };
  try { await api("/api/settings", { method: "PUT", json: { background: { kind: bg.kind, color: bg.color, blur: bg.blur, dim: bg.dim } } }); } catch (e) { toast(e.message); }
}
function stepper(label, value, unit, onChange, key, min, max, step) {
  const minus = nav(h("button", { class: "opt", type: "button", "aria-label": `${label}: meno`, "data-key": `${key}-`, onclick: () => onChange(Math.max(min, value - step)) }, "−"), "pane", line);
  const plus = nav(h("button", { class: "opt", type: "button", "aria-label": `${label}: più`, "data-key": `${key}+`, onclick: () => onChange(Math.min(max, value + step)) }, "+"), "pane", line);
  line++;
  return h("div", { class: "row" }, two(label), h("span", { class: "v" }, `${value}${unit}`), h("div", { class: "opts" }, minus, plus));
}
async function paneBackground() {
  const bg = state?.background ?? { kind: "solid", color: "#0B0B0D", blur: 12, dim: 45, minDim: 0 };
  const photo = bg.kind === "photo";
  const tints = h("div", { class: "opts" }, ...TINTS.map(([c, n], i) => nav(h("button", { class: "opt tint" + (!photo && bg.color === c ? " sel" : ""), style: `background:${c}`, type: "button", "aria-label": n, title: n, "data-key": `tint:${c}`, onclick: () => saveBg({ kind: "solid", color: c }).then(() => show("sfondo", `tint:${c}`)) }), "pane", line)));
  const tintRow = h("div", { class: "row" }, two("Tinta unita", photo ? "Ora c'è una foto" : TINTS.find(([c]) => c === bg.color)?.[1] ?? "Personalizzata"), tints);
  line++;
  const file = h("input", { type: "file", accept: "image/*", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      toast("Preparo la foto…");
      const { blob, lum } = await preparePhoto(f);
      const r = await api(`/api/background/photo?lum=${lum.toFixed(4)}`, { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg" } });
      await saveBg({ kind: "photo", dim: Math.max(bg.dim, r.minDim) });
      toast("Foto impostata");
      await show("sfondo");
    } catch (e) { toast(e.message || "Non riesco a usare questa foto", 5000); }
  });
  const pick = nav(row({ "data-key": "photo", onclick: () => file.click() }, two("Scegli una foto", "Dal PC. La foto resta sul PC e viene ridimensionata"), file), "pane", L());
  const out = [titleBar("Sfondo", "Si vede subito sulla Home"), h("div", { class: "list" }, tintRow, pick)];
  if (photo) {
    const list = out[1];
    list.append(stepper("Sfocatura", bg.blur, " px", (v) => saveBg({ blur: v }).then(() => show("sfondo", "blur+")), "blur", 0, 40, 4));
    list.append(stepper("Oscuramento", bg.dim, " %", (v) => saveBg({ dim: Math.max(v, bg.minDim ?? 0) }).then(() => show("sfondo", "dim+")), "dim", 0, 80, 5));
    if (bg.tooBright) list.append(h("div", { class: "note" }, "Foto molto chiara: il testo potrebbe leggersi male anche col massimo oscuramento."));
  }
  return out;
}

// -- Telecomando e telefoni
async function panePhones() {
  const devs = await api("/api/devices").catch(() => []);
  const list = h("div", { class: "list" });
  list.append(nav(row({ "data-key": "pair", onclick: () => { location.href = "/tv#qr"; } }, two("Collega un telefono", "Mostra il QR da inquadrare"), h("span", { class: "v" }, "›")), "pane", L()));
  for (const d of devs) {
    const removable = d.kind === "phone";
    const sub = d.kind === "pc" ? "Questo PC" : d.online ? "Collegato ora" : "Non collegato";
    list.append(nav(row({ "data-key": `dev:${d.id}`, onclick: async () => { if (!removable) return toast("Questo PC non si può rimuovere"); if (await confirmBox("Rimuovere il telefono?", `«${d.name}» non potrà più comandare il PC.`, "Rimuovi", true)) { await api(`/api/devices/${d.id}`, { method: "DELETE" }).catch((e) => toast(e.message)); void show("telefoni"); } } }, two(d.name, sub), removable ? h("span", { class: "v" }, "Rimuovi") : null), "pane", L()));
  }
  const sens = state?.settings?.sensitivity ?? 5;
  const setSettings = (patch) => api("/api/settings", { method: "PUT", json: patch }).catch((e) => toast(e.message));
  list.append(stepper("Sensibilità del trackpad", sens, "", (v) => setSettings({ sensitivity: v }).then(() => show("telefoni", "sens+")), "sens", 1, 10, 1));
  return [titleBar("Telecomando e telefoni", `${devs.filter((d) => d.kind === "phone").length} telefoni abbinati`), list];
}

// -- Audio
async function paneAudio() {
  const r = await api("/api/audio").catch(() => ({ ok: false, sinks: [] }));
  const list = h("div", { class: "list" });
  if (!r.sinks.length) list.append(h("div", { class: "note" }, "Non riesco a leggere le uscite audio (serve PipeWire con wpctl)."));
  for (const s of r.sinks) list.append(nav(row({ "data-key": `sink:${s.id}`, onclick: async () => { await api("/api/audio/default", { method: "POST", json: { id: s.id } }).catch((e) => toast(e.message)); toast(`Uscita: ${s.name}`); void show("audio", `sink:${s.id}`); } }, two(s.name, s.default ? "In uso" : null), h("span", { class: "switch" + (s.default ? " on" : "") })), "pane", L()));
  const vol = h("span", { class: "v" }, "");
  const bump = async (delta) => { const x = await wsAsk({ type: "volume", delta }); if (x.ok) vol.textContent = `${x.percent}%${x.muted ? " (muto)" : ""}`; };
  const m = nav(h("button", { class: "opt", type: "button", "aria-label": "Volume meno", onclick: () => bump(-5) }, "−"), "pane", line);
  const p = nav(h("button", { class: "opt", type: "button", "aria-label": "Volume più", onclick: () => bump(5) }, "+"), "pane", line);
  line++;
  list.append(h("div", { class: "row" }, two("Volume"), vol, h("div", { class: "opts" }, m, p)));
  return [titleBar("Audio", "Uscita e volume del PC"), list];
}

// -- Sistema
async function paneSystem() {
  const info = await api("/api/system").catch(() => ({}));
  const sinks = (await api("/api/audio").catch(() => ({ sinks: [] }))).sinks;
  const cur = sinks.find((s) => s.default);
  const timer = info.sleepTimer ?? state?.sleepTimer ?? null;
  const mins = timer?.minutes ?? 0;
  const hhmm = timer ? new Date(timer.endsAt).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : null;
  const opts = h("div", { class: "opts" }, ...[[0, "Off"], [30, "30 min"], [60, "60 min"], [90, "90 min"]].map(([v, l]) => nav(h("button", { class: "opt" + (mins === v ? " sel" : ""), type: "button", "data-key": `timer:${v}`, onclick: async () => { await api("/api/system/timer", { method: "POST", json: { minutes: v } }).catch((e) => toast(e.message)); toast(v ? `Sospensione tra ${v} minuti` : "Timer spento"); void show("sistema", `timer:${v}`); } }, l), "pane", line)));
  line++;
  // Zoom delle pagine: livello di partenza per tutti i siti; quelli regolati dal telefono si ricordano per dominio.
  const zooms = state?.zoom ?? { start: 150, sites: 0 };
  const zoomStart = stepper("Zoom di partenza dei siti", zooms.start, "%", (v) => api("/api/settings", { method: "PUT", json: { zoomStart: v } }).then(() => show("sistema", v > zooms.start ? "zoom+" : "zoom-"), (e) => toast(e.message)), "zoom", 100, 200, 25);
  const resetZooms = async () => {
    if (!(await confirmBox("Azzerare lo zoom dei siti?", `Tutti i siti tornano al livello di partenza (${zooms.start}%). Login e sessioni non cambiano.`, "Azzera"))) return;
    await api("/api/settings/zoom-reset", { method: "POST" }).then(() => toast("Zoom dei siti azzerati"), (e) => toast(e.message));
    void show("sistema", "zoom-reset");
  };
  const power = (action, title, text, ok, danger) => async () => { if (await confirmBox(title, text, ok, danger)) { await api(`/api/system/${action}`, { method: "POST" }).catch((e) => toast(e.message)); toast(action === "quit" ? "Salotto si chiude" : action === "suspend" ? "Il PC va a riposo" : "Il PC si spegne", 4000); } };
  const list = h("div", { class: "list" },
    h("div", { class: "row" }, two("Timer di spegnimento", timer ? `Sospensione alle ${hhmm}` : "Mette il PC in sospensione, non lo spegne"), opts),
    zoomStart,
    nav(row({ "data-key": "zoom-reset", onclick: resetZooms }, two("Azzera lo zoom dei siti", zooms.sites ? `${zooms.sites === 1 ? "1 sito ha" : `${zooms.sites} siti hanno`} uno zoom proprio` : "Nessun sito ha uno zoom proprio"), h("span", { class: "v" }, "›")), "pane", L()),
    nav(row({ "data-key": "audio", onclick: () => show("audio") }, two("Uscita audio", cur?.name ?? "Non disponibile"), h("span", { class: "v" }, "›")), "pane", L()),
    nav(row({ "data-key": "upd", onclick: openUpdate }, two("Aggiornamenti", "Cerca ora su origin. Salotto non cerca da solo"), h("span", { class: "v" }, `Salotto ${info.version || ""}`.trim())), "pane", L()),
    nav(row({ "data-key": "suspend", onclick: power("suspend", "Sospendere il PC?", "Il PC si addormenta. Per riaccenderlo serve il tasto fisico.", "Sospendi") }, two("Sospendi ora")), "pane", L()),
    nav(row({ "data-key": "quit", onclick: power("quit", "Uscire da Salotto?", "Si chiude l'applicazione. Il PC resta acceso.", "Esci") }, two("Esci da Salotto", "Il PC resta acceso")), "pane", L()),
    nav(row({ class: "row danger", "data-key": "off", onclick: power("poweroff", "Spegnere il PC?", "Per riaccenderlo serve il tasto fisico.", "Spegni", true) }, two("Spegni il PC", "Chiede conferma")), "pane", L()),
  );
  return [titleBar("Sistema"), list];
}

// -- Aggiornamenti: si cerca, si leggono i titoli, si conferma. I passi li esegue il server, qui si seguono.
const STEP_MARK = { todo: "·", run: "…", ok: "✓", skip: "–", fail: "✕" };
const STEP_WORD = { todo: "da fare", run: "in corso", ok: "fatto", skip: "non serve", fail: "non riuscito" };
function openUpdate() {
  const sheet = h("div", { class: "sheet upd", role: "dialog", "aria-label": "Aggiornamenti" });
  let drawn = "";
  let last = null;
  let restarting = false;
  const btn = (label, key, cls, onclick, ln) => nav(h("button", { class: `btn ${cls}`.trim(), type: "button", "data-key": key, onclick }, label), "modal", ln);

  function paint(s) {
    last = s;
    const sig = JSON.stringify([s, restarting]);
    if (sig === drawn) return;
    drawn = sig;
    const busy = restarting || ["checking", "applying", "restarting"].includes(s.phase);
    const note =
      restarting || s.phase === "restarting" ? "Salotto si riavvia. La TV riprende da sola."
      : s.phase === "checking" ? "Cerco le novità…"
      : s.phase === "ready" ? `Installare ${s.count === 1 ? "questa modifica" : `queste ${s.count} modifiche`}? Alla fine Salotto si riavvia.`
      : s.phase === "uptodate" ? "Salotto è aggiornato."
      : s.phase === "applying" ? "Aggiornamento in corso: non spegnere il PC."
      : s.phase === "done" ? "Salotto è stato aggiornato."
      : s.error;
    const steps = h("div", { class: "steps" }, s.steps.map((x) => h("div", { class: `step ${x.state}` }, h("span", { class: "mark", role: "img", "aria-label": STEP_WORD[x.state] }, STEP_MARK[x.state]), h("div", { class: "grow" }, x.label, x.detail && x.detail !== s.error ? h("span", { class: "d" }, x.detail) : null))));
    // Ogni titolo si raggiunge con le frecce: così l'elenco scorre anche dal telecomando.
    const titles = s.phase === "ready" ? h("div", { class: "commits", "aria-label": "Modifiche nuove" }, s.commits.map((t, i) => nav(h("div", { tabindex: "0", class: "commit" }, t), "modal", i)), s.count > s.commits.length ? h("div", { class: "commit" }, `e altre ${s.count - s.commits.length}`) : null) : null;
    const close = btn(s.phase === "ready" ? "Annulla" : "Chiudi", "upd-close", "", closeModal, 1000);
    const ok = s.phase === "ready" ? btn("Aggiorna", "upd-ok", "primary", install, 1000) : s.phase === "failed" ? btn("Cerca di nuovo", "upd-again", "primary", search, 1000) : null;
    sheet.replaceChildren(h("h3", null, "Aggiornamenti"), h("div", { class: "note" + (s.phase === "failed" ? " bad" : ""), role: "status" }, note), ...[titles, steps].filter(Boolean), h("div", { class: "acts" }, busy ? null : close, ok));
    if (!modal.hidden) focusEl(busy ? null : close);
  }
  async function follow() {
    while (document.contains(sheet)) {
      try {
        const s = await api("/api/update");
        restarting = false;
        paint(s);
        if (!["checking", "applying", "restarting"].includes(s.phase)) return;
      } catch {
        // Durante il riavvio il server non risponde: si riprova finché torna.
        if (last?.steps.find((x) => x.id === "riavvio")?.state === "run") { restarting = true; paint(last); }
      }
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  const post = async (path, json) => {
    try {
      paint(await api(path, { method: "POST", json }));
    } catch (e) { toast(e.message, 5000); }
    void follow();
  };
  const search = () => post("/api/update/check", {});
  const install = () => post("/api/update", { confirm: true, target: last.target });

  openModal(sheet);
  api("/api/update").then((s) => (["checking", "applying", "restarting"].includes(s.phase) ? (paint(s), void follow()) : search()), (e) => { closeModal(); toast(e.message, 5000); });
}

drawNav();
await show("siti");
focusEl(curNav());
if (location.hash === "#nuovo") { history.replaceState(null, "", "/tv/settings"); void editSite(null); }
