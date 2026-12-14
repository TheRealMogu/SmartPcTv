import { spawn } from "node:child_process";
import { ensurePrivateDir } from "./fsutil.js";
import WebSocket from "ws";
import { isWebUrl } from "./sites.js";
import { CHROME_BIN, CONFIG_DIR, CHROME_PROFILE_DIR, DEBUG_HOST, DEBUG_PORT, TV_URL } from "./config.js";

const DEBUG_BASE = `http://${DEBUG_HOST}:${DEBUG_PORT}`;

interface Target {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

async function getJson<T>(path: string, timeoutMs = 1500): Promise<T> {
  const res = await fetch(`${DEBUG_BASE}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** true se un Chrome risponde sulla porta di debug locale. */
export async function chromeAlive(): Promise<boolean> {
  try {
    await getJson("/json/version");
    return true;
  } catch {
    return false;
  }
}

/**
 * Lancia Chrome col profilo dedicato. Niente headless, nessun flag che
 * tocca le estensioni: gli adblocker restano quelli installati a mano.
 * Il profilo di tutti i giorni (~/.config/google-chrome) non viene mai usato.
 */
export async function launchChrome(): Promise<void> {
  await ensurePrivateDir(CONFIG_DIR);
  await ensurePrivateDir(CHROME_PROFILE_DIR);
  const args = [
    `--user-data-dir=${CHROME_PROFILE_DIR}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--remote-debugging-address=${DEBUG_HOST}`,
    // Cookie e password cifrati con una chiave fissa, non con quella del
    // portachiavi GNOME: i login restano validi anche se il portachiavi è
    // bloccato (login automatico, avvio da systemd) o cambia stato tra due avvii.
    ...(process.platform === "linux" ? ["--password-store=basic", "--ozone-platform-hint=auto"] : []),
    "--start-fullscreen",
    "--no-first-run",
    "--no-default-browser-check",
    TV_URL,
  ];
  const child = spawn(CHROME_BIN, args, { detached: true, stdio: "ignore" });
  child.on("error", (e) => console.error(`[chrome] avvio fallito (${CHROME_BIN}): ${e.message}`));
  child.unref();
}

async function waitAlive(timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await chromeAlive()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

/** Se Chrome è già su, lo riusa; altrimenti lo lancia e aspetta la porta. */
export async function ensureChrome(): Promise<boolean> {
  if (await chromeAlive()) return true;
  console.log("[chrome] non attivo, lo lancio col profilo dedicato");
  await launchChrome();
  const ok = await waitAlive(15_000);
  if (!ok) console.error(`[chrome] la porta ${DEBUG_PORT} non risponde dopo 15 s`);
  return ok;
}

/** Se Chrome si chiude lo riapre sulla home, con pausa crescente se fallisce. */
export function watchChrome(): () => void {
  let delay = 5_000;
  let timer: NodeJS.Timeout;
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    if (await chromeAlive()) {
      delay = 5_000;
    } else {
      console.warn("[chrome] chiuso, lo riapro sulla home");
      const ok = await ensureChrome();
      delay = ok ? 5_000 : Math.min(delay * 2, 60_000);
    }
    if (!stopped) timer = setTimeout(tick, delay);
  };
  timer = setTimeout(tick, delay);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

async function pageTarget(): Promise<Target> {
  const targets = await getJson<Target[]>("/json/list");
  const pages = targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
  const tab = pages.find((t) => t.url.startsWith(TV_URL)) ?? pages[0];
  if (!tab) throw new Error("nessuna scheda aperta in Chrome");
  return tab;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Connessione DevTools persistente alla scheda principale: testo e tasti
 * arrivano a raffica, riaprire un WebSocket a ogni carattere sarebbe lento.
 * Si riconnette da sola se la scheda o Chrome si chiudono.
 */
class Session {
  private ws: WebSocket | null = null;
  private connecting: Promise<WebSocket> | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private async connect(): Promise<WebSocket> {
    const tab = await pageTarget();
    const ws = new WebSocket(tab.webSocketDebuggerUrl!);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as { id?: number; result?: unknown; error?: { message: string } };
      if (msg.id === undefined) return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
    ws.on("close", () => {
      if (this.ws === ws) this.ws = null;
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error("scheda chiusa"));
        this.pending.delete(id);
      }
    });
    ws.on("error", () => {});
    this.ws = ws;
    return ws;
  }

  private async socket(): Promise<WebSocket> {
    if (this.ws?.readyState === WebSocket.OPEN) return this.ws;
    this.connecting ??= this.connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const ws = await this.socket();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: timeout`));
      }, 5_000);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }), (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }
}

const session = new Session();

/** Una chiamata DevTools sulla scheda principale. */
export function cdp(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  return session.call(method, params);
}

/** Apre l'indirizzo nella stessa scheda (SPEC 5.2). */
export async function navigate(url: string): Promise<void> {
  // Ultima difesa: qualunque cosa arrivi qui, in Chrome entrano solo indirizzi http(s) senza credenziali.
  if (!isWebUrl(url)) throw new Error("indirizzo non ammesso");
  await cdp("Page.navigate", { url });
}

/** Riporta la scheda sulla home. */
export function goHome(): Promise<void> {
  return navigate(TV_URL);
}

/**
 * Indietro di una pagina nella cronologia della scheda.
 * Ritorna false se non c'è una pagina precedente.
 */
export async function goBack(): Promise<boolean> {
  const h = (await cdp("Page.getNavigationHistory")) as {
    currentIndex: number;
    entries: Array<{ id: number }>;
  };
  const prev = h.entries[h.currentIndex - 1];
  if (!prev) return false;
  await cdp("Page.navigateToHistoryEntry", { entryId: prev.id });
  return true;
}

/** Testo (anche accenti e Unicode) nel campo attivo della scheda. */
export async function insertText(text: string): Promise<void> {
  await cdp("Input.insertText", { text });
}

interface KeyDef {
  key: string;
  code: string;
  vk: number;
  text?: string;
}

export const KEYS: Record<string, KeyDef> = {
  Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  Tab: { key: "Tab", code: "Tab", vk: 9 },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  Delete: { key: "Delete", code: "Delete", vk: 46 },
  Space: { key: " ", code: "Space", vk: 32, text: " " },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  Home: { key: "Home", code: "Home", vk: 36 },
  End: { key: "End", code: "End", vk: 35 },
  PageUp: { key: "PageUp", code: "PageUp", vk: 33 },
  PageDown: { key: "PageDown", code: "PageDown", vk: 34 },
};

/** Tasto speciale sulla scheda attiva (pressione e rilascio). */
export async function pressKey(name: string): Promise<void> {
  const k = KEYS[name];
  if (!k) throw new Error(`tasto sconosciuto: ${name}`);
  const base = {
    key: k.key,
    code: k.code,
    windowsVirtualKeyCode: k.vk,
    nativeVirtualKeyCode: k.vk,
  };
  await cdp("Input.dispatchKeyEvent", { ...base, type: k.text ? "keyDown" : "rawKeyDown", ...(k.text ? { text: k.text } : {}) });
  await cdp("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
}

/** Una lettera minuscola come tasto vero (scorciatoie dei player: k, j, l, f, c). Non è esposta al telefono. */
export async function pressChar(ch: string): Promise<void> {
  if (!/^[a-z]$/.test(ch)) throw new Error("tasto non ammesso");
  const vk = ch.toUpperCase().charCodeAt(0);
  const base = { key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp("Input.dispatchKeyEvent", { ...base, type: "keyDown", text: ch });
  await cdp("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
}

/** Chiude il Chrome dedicato (porta 9222) in modo ordinato, così salva cookie e sessione. */
export async function quitChrome(): Promise<void> {
  try {
    const v = await getJson<{ webSocketDebuggerUrl: string }>("/json/version");
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    await new Promise<void>((resolve) => {
      const done = () => {
        ws.terminate();
        resolve();
      };
      const t = setTimeout(done, 3000);
      ws.once("open", () => ws.send(JSON.stringify({ id: 1, method: "Browser.close" })));
      ws.once("close", () => {
        clearTimeout(t);
        resolve();
      });
      ws.once("error", done);
    });
  } catch {
    /* già chiuso */
  }
}

/** Porta Chrome in primo piano sulla home (secondo avvio dell'applicazione). */
export async function focusHome(launch: boolean): Promise<void> {
  if (launch) await ensureChrome();
  await goHome();
  await cdp("Page.bringToFront").catch(() => {});
}
