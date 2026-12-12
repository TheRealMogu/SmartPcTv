import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import WebSocket from "ws";
import { CHROME_BIN, CHROME_PROFILE_DIR, DEBUG_HOST, DEBUG_PORT, TV_URL } from "./config.js";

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
  await mkdir(CHROME_PROFILE_DIR, { recursive: true });
  const args = [
    `--user-data-dir=${CHROME_PROFILE_DIR}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--remote-debugging-address=${DEBUG_HOST}`,
    "--ozone-platform-hint=auto",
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

/** Una chiamata DevTools sulla scheda principale. */
export async function cdp(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const tab = await pageTarget();
  const ws = new WebSocket(tab.webSocketDebuggerUrl!);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`${method}: timeout`));
    }, 5_000);
    const done = (fn: () => void) => {
      clearTimeout(timer);
      ws.close();
      fn();
    };
    ws.on("open", () => ws.send(JSON.stringify({ id: 1, method, params })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as { id?: number; result?: unknown; error?: { message: string } };
      if (msg.id !== 1) return;
      done(() => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    });
    ws.on("error", (e) => done(() => reject(e)));
  });
}

/** Apre l'indirizzo nella stessa scheda (SPEC 5.2). */
export async function navigate(url: string): Promise<void> {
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
