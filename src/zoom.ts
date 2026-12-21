import WebSocket from "ws";
import { isManagedTab, verifyBrowser } from "./chrome.js";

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

/** Come è stato ottenuto lo zoom: quello vero di Chrome, oppure il ripiego. */
export type ZoomMethod = "chrome" | "emulazione";

/** Quanto può scostarsi lo zoom misurato (barra di scorrimento, bordi della finestra). I livelli distano almeno il 14 %. */
const TOLERANCE = 0.08;
const VERIFY_MS = 3_000;
/** Se la pagina delle impostazioni di Chrome non collabora si va dritti al ripiego per un po', senza riprovare ogni volta. */
const RETRY_CHROME_MS = 10 * 60_000;
const WATCH_MS = 2_000;
/** Livelli di zoom di Chrome: servono a ricavare quello esatto da una misura con i bordi della finestra. */
const CHROME_ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const near = (a: number, b: number) => Math.abs(a / b - 1) <= TOLERANCE;

let chromeBrokenUntil = 0;
/** Il ripiego in corso: vive quanto il suo collegamento DevTools, chiuderlo rimette la pagina com'era. */
let emulation: { link: BrowserLink; timer: NodeJS.Timeout } | null = null;

function stopEmulation(): void {
  if (!emulation) return;
  clearInterval(emulation.timer);
  emulation.link.close();
  emulation = null;
}

/** La scheda della TV, collegata a `link`. Non ne apre mai una nuova. */
async function attachPage(link: BrowserLink): Promise<{ targetId: string; sessionId: string }> {
  const { targetInfos } = (await link.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; type: string; url: string }> };
  const pages = targetInfos.filter((t) => t.type === "page" && isManagedTab(t.targetId) && /^https?:/.test(t.url));
  if (!pages.length) throw new Error("nessuna pagina da misurare");
  const { targetId } = pages[0]!;
  const { sessionId } = (await link.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
  return { targetId, sessionId };
}

async function windowSize(link: BrowserLink, targetId: string): Promise<{ width: number; height: number }> {
  return ((await link.send("Browser.getWindowForTarget", { targetId })) as { bounds: { width: number; height: number } }).bounds;
}

/**
 * Zoom che la pagina ha DAVVERO: larghezza della finestra diviso larghezza che vede il sito. Letto da Chrome,
 * non da script della pagina.
 */
async function measure(link: BrowserLink, page: { targetId: string; sessionId: string }): Promise<number> {
  const { width } = await windowSize(link, page.targetId);
  const m = (await link.send("Page.getLayoutMetrics", {}, page.sessionId)) as { cssLayoutViewport: { clientWidth: number } };
  const zoom = width / m.cssLayoutViewport.clientWidth;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("misura della pagina non valida");
  return zoom;
}

/** Aspetta che la pagina abbia lo zoom voluto. Ritorna l'ultima misura; errore solo se non si è mai potuto misurare. */
async function settle(link: BrowserLink, factor: number, ms: number): Promise<number> {
  const end = Date.now() + ms;
  let last: number | null = null;
  let why = new Error("pagina non misurabile");
  do {
    try {
      last = await measure(link, await attachPage(link));
      if (near(last, factor)) return last;
    } catch (e) {
      why = e as Error; // la pagina sta cambiando: si riprova
    }
    await sleep(50);
  } while (Date.now() < end);
  if (last === null) throw why;
  return last;
}

/**
 * Zoom vero del browser, come Ctrl+più: la pagina riempie la finestra e il sito vede una finestra più stretta
 * (media query, colonne), senza ricaricarsi. DevTools non ha un comando per lo zoom, quindi si usa quello
 * predefinito del profilo dedicato: una scheda di sfondo su chrome://settings, mai in primo piano, aperta
 * per un attimo e poi chiusa. Vale per tutte le schede e segue da solo navigazioni e dimensioni della finestra.
 */
async function chromeZoom(link: BrowserLink, factor: number): Promise<void> {
  const { targetId } = (await link.send("Target.createTarget", { url: SETTINGS_URL, background: true })) as { targetId: string };
  try {
    const { sessionId } = (await link.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    const evaluate = async (expression: string) =>
      ((await link.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)) as { result?: { value?: unknown } }).result?.value;
    // La pagina è pronta in meno di 0,1 s; mentre si carica la lettura può fallire.
    const end = Date.now() + READY_MS;
    while (!(await evaluate(`typeof globalThis.chrome?.settingsPrivate?.setDefaultZoom === "function"`).catch(() => false))) {
      if (Date.now() > end) throw new Error("zoom di Chrome non disponibile");
      await sleep(25);
    }
    if ((await evaluate(`new Promise((r) => chrome.settingsPrivate.setDefaultZoom(${factor}, r))`)) !== true) throw new Error("Chrome non ha accettato lo zoom");
  } finally {
    await link.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

/**
 * Ripiego: finestra logica più stretta, ingrandita di altrettanto (`scale`), con `dontSetVisibleSize` perché il
 * riquadro della pagina resti grande quanto la finestra. Senza questi due la pagina finirebbe rimpicciolita in un angolo.
 * Le dimensioni sono fisse, quindi finché è attivo si controlla la finestra e si ricalcola se cambia.
 */
async function emulate(factor: number, open: () => Promise<BrowserLink>): Promise<void> {
  stopEmulation();
  const link = await open();
  try {
    const page = await attachPage(link);
    const before = await windowSize(link, page.targetId);
    const zoom = await measure(link, page);
    const own = CHROME_ZOOMS.reduce((a, b) => (Math.abs(Math.log(b / zoom)) < Math.abs(Math.log(a / zoom)) ? b : a)); // zoom che Chrome ha già di suo
    const scale = factor / own;
    const v = ((await link.send("Runtime.evaluate", { expression: "({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })", returnByValue: true }, page.sessionId)) as { result: { value: { w: number; h: number; dpr: number } } }).result.value;
    await link.send("Emulation.setDeviceMetricsOverride", {
      width: Math.ceil((v.w * own) / scale),
      height: Math.ceil((v.h * own) / scale),
      deviceScaleFactor: (v.dpr / own) * scale,
      mobile: false,
      scale,
      dontSetVisibleSize: true,
    }, page.sessionId);
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      const mine = () => emulation?.link === link;
      try {
        const now = await windowSize(link, page.targetId).catch(() => null);
        if (mine() && (now?.width !== before.width || now.height !== before.height)) await emulate(factor, open);
      } catch (e) {
        if (mine()) stopEmulation();
        console.error(`[zoom] ripiego interrotto (${(e as Error).message}): la pagina torna alla sua dimensione normale`);
      } finally {
        busy = false;
      }
    }, WATCH_MS);
    timer.unref?.();
    emulation = { link, timer };
  } catch (e) {
    link.close();
    throw e;
  }
}

/**
 * Applica lo zoom e VERIFICA, misurando la pagina, che ci sia davvero. La strada di `chrome://settings` non è
 * garantita tra una versione di Chrome e l'altra: se non funziona, o la pagina resta a un altro zoom, si scrive
 * nel log e si passa al ripiego. Una pagina che non si riesce a misurare si lascia com'è: riempie comunque la finestra.
 */
export async function applyZoom(percent: number, open: () => Promise<BrowserLink> = openBrowserLink): Promise<ZoomMethod> {
  const factor = normalizeZoom(percent) / 100;
  stopEmulation();
  const link = await open();
  let why: string;
  try {
    if (Date.now() >= chromeBrokenUntil) {
      try {
        await chromeZoom(link, factor);
      } catch (e) {
        chromeBrokenUntil = Date.now() + RETRY_CHROME_MS;
        console.error(`[zoom] lo zoom di Chrome non funziona: ${(e as Error).message}`);
      }
    }
    const got = await settle(link, factor, Date.now() >= chromeBrokenUntil ? VERIFY_MS : 0);
    if (near(got, factor)) return "chrome";
    why = `la pagina è al ${Math.round(got * 100)}% invece del ${percent}%`;
  } finally {
    link.close();
  }
  console.error(`[zoom] ${why}: uso il ripiego (emulazione)`);
  await emulate(factor, open);
  return "emulazione";
}

/** Solo per le prove. */
export function resetZoom(): void {
  stopEmulation();
  chromeBrokenUntil = 0;
}
