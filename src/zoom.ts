import WebSocket from "ws";
import { verifyBrowser } from "./chrome.js";

export { ZOOMS, normalizeZoom, stepZoom } from "./zoomlevels.js";
import { normalizeZoom } from "./zoomlevels.js";

/** Pagina interna di Chrome che può cambiare lo zoom predefinito del browser. */
export const SETTINGS_URL = "chrome://settings/appearance";
const READY_MS = 5_000;

/** Collegamento DevTools al browser (non a una scheda). */
export interface BrowserLink {
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  close(): void;
}

/** Si collega al Chrome di Salotto, solo dopo averne verificato l'identità. */
export async function openBrowserLink(): Promise<BrowserLink> {
  const ws = new WebSocket(await verifyBrowser());
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  let nextId = 1;
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  ws.on("error", () => {});
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString()) as { id?: number; result?: unknown; error?: { message: string } };
    const p = m.id === undefined ? undefined : pending.get(m.id);
    if (!p) return;
    pending.delete(m.id!);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error.message));
    else p.resolve(m.result);
  });
  ws.on("close", () => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("Chrome chiuso"));
    }
    pending.clear();
  });
  return {
    send: (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) return reject(new Error("Chrome chiuso"));
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method}: timeout`));
        }, READY_MS);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      }),
    close: () => ws.close(),
  };
}

/**
 * Zoom vero del browser, come Ctrl+più: la pagina riempie la finestra e il sito vede una finestra più stretta
 * (media query, colonne), senza ricaricarsi. DevTools non ha un comando per lo zoom, quindi si usa quello
 * predefinito del profilo dedicato: una scheda di sfondo su chrome://settings, mai in primo piano, aperta
 * per un attimo e poi chiusa. Vale per tutte le schede e segue da solo navigazioni e dimensioni della finestra.
 *
 * Non si usa `Emulation.setDeviceMetricsOverride`: con una finestra vera rimpicciolisce il riquadro della pagina
 * dentro la finestra (il resto resta vuoto), anche se le misure lette dalla pagina sembrano giuste.
 */
export async function applyZoom(percent: number, open: () => Promise<BrowserLink> = openBrowserLink): Promise<void> {
  const factor = normalizeZoom(percent) / 100;
  const link = await open();
  let targetId: string | undefined;
  try {
    ({ targetId } = (await link.send("Target.createTarget", { url: SETTINGS_URL, background: true })) as { targetId: string });
    const { sessionId } = (await link.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    const evaluate = async (expression: string) =>
      ((await link.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)) as { result?: { value?: unknown } }).result?.value;
    // La pagina è pronta in meno di 0,1 s; mentre si carica la lettura può fallire.
    const end = Date.now() + READY_MS;
    while (!(await evaluate(`typeof globalThis.chrome?.settingsPrivate?.setDefaultZoom === "function"`).catch(() => false))) {
      if (Date.now() > end) throw new Error("zoom di Chrome non disponibile");
      await new Promise((r) => setTimeout(r, 25));
    }
    if ((await evaluate(`new Promise((r) => chrome.settingsPrivate.setDefaultZoom(${factor}, r))`)) !== true) throw new Error("Chrome non ha accettato lo zoom");
  } finally {
    if (targetId) await link.send("Target.closeTarget", { targetId }).catch(() => {});
    link.close();
  }
}
