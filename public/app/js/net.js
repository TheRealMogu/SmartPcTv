// Collegamento al mini PC: token del dispositivo, API, WebSocket con riconnessione.
import { authFetch, clearToken, ensureLocalToken, getToken, isLocalHost, pairWithCode, setToken } from "../../shared/session.js";

export { clearToken, setToken, pairWithCode, ensureLocalToken, getToken };
export const isLocal = isLocalHost;
const $ = (id) => document.getElementById(id);

export const store = {
  token: getToken(),
  connected: false,
  everConnected: false,
  state: null, // ultimo messaggio "state" dal server
};
export const bus = new EventTarget();
const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = (name, fn) => {
  // Si toglie lo stesso oggetto che si è aggiunto (il wrapper), non `fn`: altrimenti l'ascoltatore resta per sempre.
  const wrapper = (e) => fn(e.detail);
  bus.addEventListener(name, wrapper);
  return () => bus.removeEventListener(name, wrapper);
};

/**
 * L'indirizzo del QR porta "#p=CODICE" (codice di abbinamento, valido 5 minuti, una sola volta):
 * si scambia col token del dispositivo. Il frammento non viaggia mai nelle richieste.
 * Lanciata dall'icona sulla Home ("#d=TOKEN", messo qui sotto dopo l'abbinamento in Safari) l'app
 * riceve il token senza un secondo QR.
 */
export async function readPairingFromHash() {
  const p = /[#&]p=([A-Za-z0-9-]+)/.exec(location.hash)?.[1];
  const d = /[#&]d=([A-Za-z0-9_-]+)/.exec(location.hash)?.[1];
  if (p) {
    try {
      const r = await pairWithCode(p);
      store.token = getToken();
      // Safari: il token resta nell'indirizzo, così "Aggiungi a Home" porta con sé il collegamento.
      history.replaceState(null, "", standalone() ? location.pathname : `${location.pathname}#d=${r.token}`);
      return { ok: true };
    } catch (e) {
      history.replaceState(null, "", location.pathname);
      return { ok: false, error: e.status === 429 ? "Troppi tentativi: riprova tra un minuto." : "Il QR è scaduto o già usato: ne serve uno nuovo (sulla TV, tasto QR)." };
    }
  }
  if (d && standalone() && !getToken()) {
    setToken(d);
    store.token = d;
    history.replaceState(null, "", location.pathname);
    return { ok: true };
  }
  if (d && standalone()) history.replaceState(null, "", location.pathname);
  return { ok: false, error: "" };
}

export const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// ------------------------------------------------------------------- API

export async function api(path, { method = "GET", json, body, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  let payload = body;
  if (json !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(json);
  }
  const res = await authFetch(path, { method, headers: h, body: payload });
  store.token = getToken();
  if (res.status === 401) {
    clearToken();
    store.token = null;
    emit("auth-failed");
    throw new Error("dispositivo non abbinato");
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
  if (!getToken()) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(retryTimer);
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    sock.send(JSON.stringify({ type: "auth", token: getToken() }));
  };
  sock.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "state") {
      retry = 500;
      store.state = msg;
      setConnected(true);
      emit("state", msg);
    } else if (msg.type === "auth-failed") {
      lost();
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
      // Il server ci ha rifiutato (dispositivo rimosso): bisogna abbinarsi di nuovo.
      $("strip").hidden = true;
      lost();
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

/** Il token non vale più. Sul PC se ne chiede uno nuovo da solo; sul telefono serve un QR nuovo. */
async function lost() {
  wanted = false;
  clearToken();
  store.token = null;
  if (isLocalHost && (await ensureLocalToken(true))) {
    store.token = getToken();
    connect();
    return;
  }
  emit("auth-failed");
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
    let t = 0;
    let done = false;
    // Una sola uscita: toglie l'ascoltatore e il timer, in qualunque modo finisca.
    const finish = (r) => {
      if (done) return;
      done = true;
      off();
      clearTimeout(t);
      resolve(r);
    };
    const off = on("result", (r) => {
      if (r.cmd === cmd) finish(r);
    });
    t = setTimeout(() => finish({ ok: false }), 5000);
    if (!send(msg)) finish({ ok: false });
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && wanted) {
    if (!store.connected) connect();
    else send({ type: "ping" });
  }
});
addEventListener("online", () => wanted && !store.connected && connect());
