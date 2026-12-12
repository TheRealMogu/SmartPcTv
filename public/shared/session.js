// Sessione condivisa da TV (/tv) e app (/app): token del dispositivo, chiamate all'API con il token,
// abbinamento locale del PC e immagini protette (le icone e lo sfondo stanno dietro al token).

export const TOKEN_KEY = "salotto.token";
export const isLocalHost = ["127.0.0.1", "localhost"].includes(location.hostname);

export const getToken = () => localStorage.getItem(TOKEN_KEY);
// Il token è sensibile alle maiuscole: si salva com'è.
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, String(t).trim());
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

let localPairing = null;

/** Sul PC: chiede a Salotto il token di "Questo PC" (il server lo dà solo se la richiesta è locale e legittima). */
export function ensureLocalToken(force = false) {
  if (!isLocalHost) return Promise.resolve(false);
  if (!force && getToken()) return Promise.resolve(true);
  localPairing ??= fetch("/api/pair/local", { method: "POST" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d?.token) {
        setToken(d.token);
        return true;
      }
      return false;
    })
    .catch(() => false)
    .finally(() => {
      localPairing = null;
    });
  return localPairing;
}

/** fetch con il token. Se il PC ha perso il token (o non vale più) lo richiede una volta e riprova. */
export async function authFetch(path, opts = {}) {
  const run = () => fetch(path, { ...opts, headers: { ...(opts.headers ?? {}), Authorization: `Bearer ${getToken() ?? ""}` } });
  let res = await run();
  if (res.status === 401 && isLocalHost && (await ensureLocalToken(true))) res = await run();
  return res;
}

const blobs = new Map();
/** Immagine protetta (icona, sfondo) come indirizzo locale del browser. La chiave è il percorso con la sua versione. */
export async function blobUrl(path) {
  if (blobs.has(path)) return blobs.get(path);
  const res = await authFetch(path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  // Una sola versione per immagine: si libera la precedente (stesso percorso senza ?v=).
  const base = path.split("?")[0];
  for (const [k, v] of blobs) if (k.split("?")[0] === base) (URL.revokeObjectURL(v), blobs.delete(k));
  blobs.set(path, url);
  return url;
}

/** Nome da mostrare nell'elenco dei dispositivi. */
export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Telefono Android";
  return "Telefono";
}

/** Scambia il codice del QR (o scritto a mano) con il token del dispositivo. */
export async function pairWithCode(code) {
  const res = await fetch("/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, name: deviceName() }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  setToken(data.token);
  return data;
}
