import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import WebSocket from "ws";
import { HOST, PORT } from "./config.js";
import { dpadSource } from "./dpad.js";
import { verifyBrowser } from "./chrome.js";

/** Nome casuale a ogni avvio: una pagina non può indovinarlo (e lo script lo toglie comunque da window). */
export const BINDING = `_s${randomBytes(12).toString("hex")}`;
const RETRY_MS = 2000;
export const SOURCE_FILE = join(dirname(fileURLToPath(import.meta.url)), "overlay-inject.js");

/** Il binding accetta solo due parole; qualunque altra cosa si ignora. */
export function navPayload(p: unknown): NavAction | null {
  return p === "home" || p === "back" ? p : null;
}

export type NavAction = "home" | "back";
interface TargetInfo {
  targetId: string;
  type: string;
  url: string;
}
interface Msg {
  id?: number;
  method?: string;
  params?: any;
  result?: unknown;
  error?: { message: string };
  sessionId?: string;
}

/**
 * Tiene l'overlay Home/Indietro in ogni pagina (e iframe) di Chrome, e lo script delle frecce (D-pad) in ogni pagina.
 *
 * Si collega al browser, osserva le schede e, per ognuna, registra il binding
 * e lo script da eseguire a ogni nuovo documento. Se Chrome si chiude o si
 * riapre, si ricollega e rifà tutto da capo.
 *
 * `onPage` riceve l'indirizzo di ogni scheda: quando la si scopre (`fresh`) e a ogni cambio.
 *
 * I pulsanti non fanno richieste HTTP: chiamano un binding DevTools, così le
 * pagine dei siti non hanno bisogno di raggiungere il server locale (niente CORS,
 * nessuna origine esterna ammessa sulle API).
 */
export function startOverlay(onNav: (a: NavAction) => void, onPage: (targetId: string, url: string, fresh: boolean) => void = () => {}): () => void {
  let stopped = false;
  let ws: WebSocket | null = null;
  let retry: NodeJS.Timeout | undefined;
  let source: string | null = null;

  const loadSource = async (): Promise<string> => {
    source ??= (await readFile(SOURCE_FILE, "utf8")).replaceAll("__TV_ORIGIN__", `http://${HOST}:${PORT}`).replaceAll("__BINDING__", BINDING);
    return source;
  };

  const connect = async (): Promise<void> => {
    // Si inietta solo nel Chrome di Salotto (profilo dedicato): altrimenti si riprova più tardi.
    const webSocketDebuggerUrl = await verifyBrowser();
    const code = await loadSource();
    const dpad = await dpadSource();
    const sock = new WebSocket(webSocketDebuggerUrl);
    ws = sock;
    let nextId = 1;
    const seen = new Set<string>();

    const send = (method: string, params: object = {}, sessionId?: string) => {
      if (sock.readyState !== WebSocket.OPEN) return Promise.resolve();
      const id = nextId++;
      sock.send(JSON.stringify({ id, method, params, sessionId }));
      return Promise.resolve();
    };

    const setup = async (sessionId: string, isPage: boolean) => {
      // Ordine importante: il binding deve esistere prima che lo script giri.
      await send("Runtime.addBinding", { name: BINDING }, sessionId);
      await send("Runtime.enable", {}, sessionId);
      await send("Page.enable", {}, sessionId);
      await send("Page.addScriptToEvaluateOnNewDocument", { source: code, runImmediately: true }, sessionId);
      // Frecce (D-pad): solo nel documento principale, con lo stesso meccanismo.
      if (isPage) await send("Page.addScriptToEvaluateOnNewDocument", { source: dpad, runImmediately: true }, sessionId);
    };

    sock.on("open", () => {
      void send("Target.setDiscoverTargets", { discover: true });
    });
    sock.on("message", (raw) => {
      const m = JSON.parse(raw.toString()) as Msg;
      if (m.method === "Target.targetCreated") {
        const t = m.params.targetInfo as TargetInfo;
        if (t.type === "page") onPage(t.targetId, t.url, true);
        if ((t.type === "page" || t.type === "iframe") && !seen.has(t.targetId)) {
          seen.add(t.targetId);
          void send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
        }
      } else if (m.method === "Target.targetInfoChanged") {
        const t = m.params.targetInfo as TargetInfo;
        if (t.type === "page") onPage(t.targetId, t.url, false);
      } else if (m.method === "Target.attachedToTarget") {
        const t = m.params.targetInfo as TargetInfo;
        if (t.type === "page" || t.type === "iframe") void setup(m.params.sessionId as string, t.type === "page");
      } else if (m.method === "Runtime.bindingCalled" && m.params?.name === BINDING) {
        const a = navPayload(m.params.payload);
        if (a) onNav(a);
      }
    });
    sock.on("error", () => {});
    sock.on("close", () => {
      if (ws === sock) ws = null;
      schedule();
    });
  };

  const schedule = () => {
    if (stopped) return;
    clearTimeout(retry);
    retry = setTimeout(() => {
      connect().catch(() => schedule());
    }, RETRY_MS);
  };

  connect().catch(() => schedule());

  return () => {
    stopped = true;
    clearTimeout(retry);
    ws?.close();
  };
}
