import { spawn } from "node:child_process";
import { chmod, lstat, mkdir, readFile, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { ensurePrivateDir } from "./fsutil.js";
import { debugBase, debugState, type PortState } from "./devtools.js";
import WebSocket from "ws";
import { isWebUrl } from "./sites.js";
import { CHROME_BIN, CONFIG_DIR, CHROME_PROFILE_DIR, DEBUG_HOST, TV_URL } from "./config.js";

interface Target {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

async function getJson<T>(path: string, timeoutMs = 1500, base: string = debugBase()): Promise<T> {
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** L'indirizzo è la home di Salotto (o una sua pagina): `/tv`, `/tv/…`, `/tv?…`, `/tv#…`. */
export function isHomeUrl(url: string, home: string = TV_URL): boolean {
  return url === home || (url.startsWith(home) && "/?#".includes(url[home.length]!));
}

/** `a` sta dentro `dir` (entrambi già risolti con realpath), ed è un'altra cartella. */
export function isInside(a: string, dir: string): boolean {
  const r = relative(dir, a);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
}

/**
 * Il profilo dedicato, risolto con realpath (symlink compresi). Deve stare davvero dentro la cartella dati
 * di Salotto: un profilo che con un collegamento punta altrove (per esempio al profilo di tutti i giorni) si rifiuta.
 */
export async function resolveProfile(profile: string = CHROME_PROFILE_DIR, dataDir: string = CONFIG_DIR): Promise<string> {
  const [p, d] = await Promise.all([realpath(profile), realpath(dataDir)]);
  if (!isInside(p, d)) throw new Error("il profilo di Chrome non sta dentro la cartella dati di Salotto: non lo uso");
  return p;
}

/** Contenuto di `DevToolsActivePort`: riga 1 la porta, riga 2 il percorso `/devtools/browser/<id>`. */
export function parseActivePort(text: string): { port: number; path: string } | null {
  const [p, path] = text.split(/\r?\n/);
  const port = Number(p);
  if (!Number.isInteger(port) || port <= 0 || !path || !/^\/devtools\/browser\/[A-Za-z0-9-]+$/.test(path.trim())) return null;
  return { port, path: path.trim() };
}

/**
 * Il browser che risponde su `wsUrl` è quello che ha scritto `DevToolsActivePort` nel nostro profilo?
 * Stessa porta, stesso host locale, stesso percorso (l'id cambia a ogni avvio, quindi un file vecchio non basta).
 */
export function sameBrowser(wsUrl: string, active: { port: number; path: string } | null): boolean {
  if (!active) return false;
  let u: URL;
  try {
    u = new URL(wsUrl);
  } catch {
    return false;
  }
  return u.protocol === "ws:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && Number(u.port) === active.port && u.pathname === active.path;
}

/**
 * Sceglie la scheda gestita da Salotto. Prima quella già riconosciuta (per id); altrimenti l'unica
 * pagina sulla home di Salotto. Mai "la prima che capita": nel dubbio ritorna null.
 */
export function pickManagedTab(pages: Target[], managedId: string | null, home: string = TV_URL): Target | null {
  const usable = pages.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (managedId) {
    const known = usable.find((t) => t.id === managedId);
    if (known) return known;
  }
  const homes = usable.filter((t) => isHomeUrl(t.url, home));
  return homes.length === 1 ? homes[0]! : null;
}

/** Dove e come si controlla il Chrome. I valori veri sono quelli di config; le prove danno i loro. */
export interface BrowserSite {
  profile: string;
  dataDir: string;
  /** Tentativi (a 200 ms) in attesa che Chrome scriva il file della porta. */
  tries: number;
  /** Dove si tiene la porta scoperta. */
  state: PortState;
}
const REAL_SITE: BrowserSite = { profile: CHROME_PROFILE_DIR, dataDir: CONFIG_DIR, tries: 3, state: debugState };
/** Dopo l'avvio Chrome impiega un po' a scrivere il file: si aspetta fino a circa 5 s. */
const LAUNCH_TRIES = 25;

/** Una sola verifica per ogni avvio di Chrome (l'id del browser cambia a ogni avvio). */
let verifiedBrowser: string | null = null;

/**
 * Trova il Chrome di Salotto e ne verifica l'identità. Chrome, avviato con porta 0, scrive nel PROPRIO profilo
 * `DevToolsActivePort`: riga 1 la porta scelta, riga 2 `/devtools/browser/<id>`. Si legge quello del profilo
 * dedicato (risolto con `realpath`) e si controlla che la porta risponda e che /json/version dichiari lo stesso
 * id: un file rimasto da un Chrome chiuso o crollato non passa (porta muta o id diverso) e si ignora.
 * Un Chrome estraneo non scrive nel nostro profilo, quindi non può passare. Nel dubbio: errore.
 * Ritorna l'indirizzo WebSocket del browser e ricorda la porta in `site.state`.
 */
export async function verifyBrowser(site: BrowserSite = REAL_SITE, tries: number = site.tries): Promise<string> {
  const profile = await resolveProfile(site.profile, site.dataDir);
  let why = "nessun Chrome di Salotto in esecuzione";
  for (let i = 0; i < Math.max(1, tries); i++) {
    const active = parseActivePort(await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => ""));
    if (active) {
      try {
        const base = `http://${DEBUG_HOST}:${active.port}`;
        const v = await getJson<{ webSocketDebuggerUrl?: string }>("/json/version", 1000, base);
        if (v.webSocketDebuggerUrl && sameBrowser(v.webSocketDebuggerUrl, active)) {
          site.state.port = active.port;
          if (site === REAL_SITE) verifiedBrowser = v.webSocketDebuggerUrl;
          return v.webSocketDebuggerUrl;
        }
        why = `il Chrome sulla porta ${active.port} non è quello di Salotto (id diverso da quello del suo profilo): non lo comando`;
      } catch {
        why = "il file DevToolsActivePort è vecchio (la porta non risponde)";
      }
    } else why = "DevToolsActivePort non trovato nel profilo di Salotto";
    if (i + 1 < tries) await new Promise((r) => setTimeout(r, 200));
  }
  if (site === REAL_SITE) verifiedBrowser = null;
  site.state.port = null;
  throw new Error(why);
}

/** true se il Chrome di Salotto (verificato, non uno qualunque) è in esecuzione. */
export async function chromeAlive(site: BrowserSite = REAL_SITE): Promise<boolean> {
  try {
    await verifyBrowser(site, 1);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prepara il profilo dedicato. Prima si RISOLVE e si valida (realpath, deve stare dentro la cartella dati), poi
 * soltanto sul percorso risolto si fa chmod: nessun permesso fuori dalla cartella dati viene mai toccato, anche
 * se il profilo fosse un collegamento. Il file della porta rimasto da un avvio precedente si toglie.
 */
export async function prepareProfile(site: Pick<BrowserSite, "profile" | "dataDir"> = REAL_SITE): Promise<string> {
  await ensurePrivateDir(site.dataDir);
  if (!(await lstat(site.profile).catch(() => null))) await mkdir(site.profile, { mode: 0o700 }); // nuovo: nessun collegamento da seguire
  const real = await resolveProfile(site.profile, site.dataDir);
  await chmod(real, 0o700).catch(() => {});
  await unlink(join(real, "DevToolsActivePort")).catch(() => {});
  return real;
}

/**
 * Lancia Chrome col profilo dedicato. Niente headless, nessun flag che
 * tocca le estensioni: gli adblocker restano quelli installati a mano.
 * Il profilo di tutti i giorni (~/.config/google-chrome) non viene mai usato.
 */
export async function launchChrome(): Promise<void> {
  const profile = await prepareProfile();
  const args = [
    `--user-data-dir=${profile}`,
    // Porta 0 = una porta libera scelta dal sistema; Chrome la scrive in DevToolsActivePort nel profilo
    // (con una porta fissa non scrive quel file, e senza il file l'identità non si può verificare).
    "--remote-debugging-port=0",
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

/**
 * Se il Chrome di Salotto è già su (anche partito prima di questo avvio di Salotto), si riaggancia: si legge
 * DevToolsActivePort e si verifica l'id. Altrimenti lo lancia (porta 0) e aspetta il file fino a circa 5 s.
 * In ogni caso dice "ok" solo dopo la verifica d'identità; il motivo del rifiuto resta in `lastChromeError`.
 */
export async function ensureChrome(site: BrowserSite = REAL_SITE, launch: () => Promise<void> = launchChrome, tries: number = LAUNCH_TRIES): Promise<boolean> {
  lastChromeError = null;
  if (await chromeAlive(site)) return true;
  console.log("[chrome] non attivo, lo lancio col profilo dedicato");
  try {
    await launch();
    await verifyBrowser(site, tries);
    return true;
  } catch (e) {
    lastChromeError = (e as Error).message;
    console.error(`[chrome] ${lastChromeError}`);
    return false;
  }
}

/** Perché l'ultimo `ensureChrome()` ha detto no (null se è andato bene). */
export let lastChromeError: string | null = null;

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

let managedId: string | null = null;

/** La scheda di Salotto, mai un'altra. Se non c'è più, ne apre una nuova sulla home (solo in un Chrome verificato). */
async function pageTarget(): Promise<Target> {
  await verifyBrowser();
  const list = async () => getJson<Target[]>("/json/list");
  let tab = pickManagedTab(await list(), managedId);
  if (!tab) {
    const known = managedId;
    managedId = null;
    if (known === null) {
      // Primo riconoscimento ambiguo (zero o più schede sulla home): se zero, se ne apre una nostra.
      const homes = (await list()).filter((t) => t.type === "page" && isHomeUrl(t.url));
      if (homes.length > 1) throw new Error("più schede sulla home di Salotto: non so quale comandare");
    }
    const res = await fetch(`${debugBase()}/json/new?${encodeURIComponent(TV_URL)}`, { method: "PUT", signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error("non riesco ad aprire la scheda di Salotto");
    const created = (await res.json()) as Target;
    tab = created.webSocketDebuggerUrl ? created : (await list()).find((t) => t.id === created.id) ?? null;
    if (!tab) throw new Error("scheda di Salotto non trovata");
  }
  managedId = tab.id;
  return tab;
}

/** Solo per le prove. */
export function resetManagedTab(): void {
  managedId = null;
  verifiedBrowser = null;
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

/**
 * Chiude il Chrome dedicato in modo ordinato, così salva cookie e sessione. Prima ne verifica l'identità:
 * un Chrome estraneo sulla porta non si chiude mai. Ritorna true se ha mandato la chiusura.
 */
export async function quitChrome(site: BrowserSite = REAL_SITE): Promise<boolean> {
  try {
    const url = await verifyBrowser(site);
    const ws = new WebSocket(url);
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
    return true;
  } catch {
    return false; // già chiuso, o non è il nostro: non si tocca
  }
}

/** Porta Chrome in primo piano sulla home (secondo avvio dell'applicazione). */
export async function focusHome(launch: boolean): Promise<void> {
  if (launch) await ensureChrome();
  await goHome();
  await cdp("Page.bringToFront").catch(() => {});
}
