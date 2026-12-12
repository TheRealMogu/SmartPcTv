// Collegamento al mini PC: codice, API, WebSocket con riconnessione.

const KEY = "salotto.token";
export const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
const $ = (id) => document.getElementById(id);

export const store = {
  token: localStorage.getItem(KEY),
  connected: false,
  everConnected: false,
  state: null, // ultimo messaggio "state" dal server
};
export const bus = new EventTarget();
const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = (name, fn) => {
  bus.addEventListener(name, (e) => fn(e.detail));
  return () => bus.removeEventListener(name, fn);
};

const normalize = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function setToken(t) {
  store.token = normalize(t);
  localStorage.setItem(KEY, store.token);
}
export function clearToken() {
  store.token = null;
  localStorage.removeItem(KEY);
}

/** Il QR porta "/#t=CODICE": si salva e si tiene l'indirizzo com'è (serve per "Aggiungi a Home"). */
export function readTokenFromHash() {
  const m = /[#&]t=([A-Za-z0-9-]+)/.exec(location.hash);
  if (m) {
    setToken(m[1]);
    return true;
  }
  return false;
}

export const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// ------------------------------------------------------------------- API

export async function api(path, { method = "GET", json, body, headers = {}, raw = false } = {}) {
  const h = { Authorization: `Bearer ${store.token ?? ""}`, ...headers };
  let payload = body;
  if (json !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(json);
  }
  const res = await fetch(path, { method, headers: h, body: payload });
  if (res.status === 401) {
    clearToken();
    emit("auth-failed");
    throw new Error("codice non valido");
  }
  if (raw) {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || `HTTP ${res.status}`);
    e.status = res.status;
    e.data = data;
    throw e;
  }
  return data;
}

// ------------------------------------------------------------- WebSocket

let ws = null;
let retry = 500;
let retryTimer = 0;
let pingTimer = 0;
let pongTimer = 0;
let wanted = false;

function setConnected(v) {
  if (store.connected === v) return;
  store.connected = v;
  if (v) store.everConnected = true;
  $("strip").hidden = v || !wanted;
  emit("connection", v);
}

export function connect() {
  wanted = true;
  if (!store.token && !isLocal) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(retryTimer);
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    // Dal PC (loopback) il server non chiede il codice.
    if (!isLocal) sock.send(JSON.stringify({ type: "auth", token: store.token }));
  };
  sock.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "state") {
      retry = 500;
      store.state = msg;
      setConnected(true);
      emit("state", msg);
    } else if (msg.type === "auth-failed") {
      clearToken();
      wanted = false;
      emit("auth-failed");
    } else if (msg.type === "pong") {
      clearTimeout(pongTimer);
    } else {
      emit(msg.type, msg);
    }
  };
  sock.onclose = (ev) => {
    if (ws === sock) ws = null;
    clearInterval(pingTimer);
    setConnected(false);
    if (ev.code === 4401) {
      // Codice non valido o rigenerato: bisogna collegarsi di nuovo.
      clearToken();
      wanted = false;
      $("strip").hidden = true;
      emit("auth-failed");
      return;
    }
    if (wanted) {
      retryTimer = setTimeout(connect, retry);
      retry = Math.min(retry * 2, 8000);
    }
  };
  sock.onerror = () => {};
  // Su iPhone il socket può morire senza avvisare quando l'app va in secondo piano.
  clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (!store.connected || !ws) return;
    ws.send(JSON.stringify({ type: "ping" }));
    clearTimeout(pongTimer);
    pongTimer = setTimeout(() => ws && ws.close(), 5000);
  }, 15000);
}

export function disconnect() {
  wanted = false;
  clearTimeout(retryTimer);
  ws?.close();
}

export function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN && store.connected) {
    ws.send(JSON.stringify(msg));
    return true;
  }
  return false;
}

/** Comando con risposta (volume, testo…): risolve col messaggio "result". */
export function sendWait(msg, cmd = msg.type) {
  return new Promise((resolve) => {
    const off = on("result", (r) => {
      if (r.cmd !== cmd) return;
      off();
      clearTimeout(t);
      resolve(r);
    });
    const t = setTimeout(() => {
      off();
      resolve({ ok: false });
    }, 5000);
    if (!send(msg)) {
      off();
      clearTimeout(t);
      resolve({ ok: false });
    }
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && wanted) {
    if (!store.connected) connect();
    else send({ type: "ping" });
  }
});
addEventListener("online", () => wanted && !store.connected && connect());
