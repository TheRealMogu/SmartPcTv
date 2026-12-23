import { spawn } from "node:child_process";
import { chmod, lstat, mkdir, readFile, readlink, realpath, unlink } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { ensurePrivateDir } from "./fsutil.js";
import { debugBase, debugState, type PortState } from "./devtools.js";
import WebSocket from "ws";
import { isWebUrl } from "./sites.js";
import { CHROME_BIN, CONFIG_DIR, CHROME_PROFILE_DIR, DEBUG_HOST, TV_URL } from "./config.js";
import { platform } from "./platform/index.js";
import { usesProfile } from "./platform/common.js";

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
  const [p, d] = await Promise.all([realpath(resolve(dataDir, profile)), realpath(dataDir)]);
  if (!isInside(p, d)) throw new Error(NOT_INSIDE);
  return p;
}

const NOT_INSIDE = "il profilo di Chrome non sta dentro la cartella dati di Salotto: non lo uso";

/** Percorso vero (realpath) della parte che esiste già, più i pezzi ancora da creare. */
async function realSoFar(path: string): Promise<string> {
  const missing: string[] = [];
  for (let cur = path; ; ) {
    try {
      return join(await realpath(cur), ...missing);
    } catch (e) {
      const up = dirname(cur);
      if ((e as NodeJS.ErrnoException).code !== "ENOENT" || up === cur) throw e;
      missing.unshift(basename(cur));
      cur = up;
    }
  }
}

/**
 * Controllo del profilo PRIMA di creare o toccare qualunque cosa. La cartella dati deve essere un percorso
 * assoluto; il profilo, se relativo, si risolve rispetto alla cartella dati (mai rispetto alla cartella corrente).
 * Deve stare dentro la cartella dati ed esserne un'altra cartella, sia a parole sia nei percorsi veri della
 * parte che esiste già (collegamenti compresi). Ritorna i due percorsi assoluti.
 */
export async function checkProfile(profile: string, dataDir: string): Promise<{ profile: string; dataDir: string }> {
  if (!isAbsolute(dataDir)) throw new Error("la cartella dati di Salotto deve essere un percorso assoluto");
  const d = resolve(dataDir);
  const p = resolve(d, profile);
  if (!isInside(p, d)) throw new Error(NOT_INSIDE);
  const [rp, rd] = await Promise.all([realSoFar(p), realSoFar(d)]);
  if (!isInside(rp, rd)) throw new Error(NOT_INSIDE);
  return { profile: p, dataDir: d };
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
  /** Attese crescenti per /json/version quando la porta è lenta (risponde tardi, non è muta). */
  timeouts?: number[];
  /** Tempo massimo di una verifica intera, anche quando la porta è lenta. */
  budgetMs?: number;
  /** Dopo un nostro avvio di Chrome, per quanto non lo si rilancia né si dice di chiuderlo (avvio lento). */
  startupGraceMs?: number;
}
const REAL_SITE: BrowserSite = { profile: CHROME_PROFILE_DIR, dataDir: CONFIG_DIR, tries: 3, state: debugState };
/**
 * Dopo l'avvio Chrome impiega un po' a scrivere il file: su un PC appena acceso o sotto carico anche decine di
 * secondi. Si controlla ogni 200 ms fino a 45 s prima di dare errore (prima: 25 tentativi, circa 5 s).
 */
const LAUNCH_WAIT_MS = 45_000;
const LAUNCH_TRIES = Math.ceil(LAUNCH_WAIT_MS / 200);
/** Per 90 s dal nostro avvio un Chrome che non risponde ancora è "in avvio": niente secondo Chrome, niente "chiudilo". */
const STARTUP_GRACE_MS = 90_000;
/** Quando abbiamo avviato Chrome per ciascun sito (tolto se il processo lanciato si chiude). */
const launchedAt = new WeakMap<BrowserSite, number>();
/** Porta che tarda: si riprova con attese più lunghe, entro circa 10 s in tutto. */
const PROBE_TIMEOUTS = [1_000, 3_000, 6_000];
const VERIFY_BUDGET_MS = 10_000;
const CLOSE_AND_RESTART = "Chiudi Chrome di Salotto e riavvia";

/** Perché la verifica non è passata: file assente, porta muta (file vecchio), porta lenta, browser con un altro id. */
export type CheckFailure = "missing" | "stale" | "slow" | "foreign";
export class ChromeCheckError extends Error {
  constructor(
    message: string,
    readonly kind: CheckFailure,
  ) {
    super(message);
  }
}

/** Una sola verifica per ogni avvio di Chrome (l'id del browser cambia a ogni avvio). */
let verifiedBrowser: string | null = null;

/**
 * Trova il Chrome di Salotto e ne verifica l'identità. Chrome, avviato con porta 0, scrive nel PROPRIO profilo
 * `DevToolsActivePort`: riga 1 la porta scelta, riga 2 `/devtools/browser/<id>`. Si legge quello del profilo
 * dedicato (risolto con `realpath`) e si controlla che la porta risponda e che /json/version dichiari lo stesso
 * id: un file rimasto da un Chrome chiuso o crollato non passa (porta muta o id diverso) e si ignora.
 * Una porta che risponde tardi non è una porta muta: si riprova con un'attesa più lunga (1, 3, 6 s), ma la
 * verifica intera non supera circa 10 s.
 * Un Chrome estraneo non scrive nel nostro profilo, quindi non può passare. Nel dubbio: errore (`ChromeCheckError`).
 * Ritorna l'indirizzo WebSocket del browser e ricorda la porta in `site.state`.
 */
export async function verifyBrowser(site: BrowserSite = REAL_SITE, tries: number = site.tries, budgetMs: number = site.budgetMs ?? VERIFY_BUDGET_MS): Promise<string> {
  const profile = await resolveProfile(site.profile, site.dataDir);
  const steps = site.timeouts ?? PROBE_TIMEOUTS;
  const deadline = Date.now() + budgetMs;
  let fail = new ChromeCheckError("nessun Chrome di Salotto in esecuzione", "missing");
  let step = 0;
  for (let i = 0; ; ) {
    const active = parseActivePort(await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => ""));
    if (active) {
      try {
        const base = `http://${DEBUG_HOST}:${active.port}`;
        const wait = Math.max(1, Math.min(steps[step]!, deadline - Date.now()));
        const v = await getJson<{ webSocketDebuggerUrl?: string }>("/json/version", wait, base);
        if (v.webSocketDebuggerUrl && sameBrowser(v.webSocketDebuggerUrl, active)) {
          site.state.port = active.port;
          if (site === REAL_SITE) verifiedBrowser = v.webSocketDebuggerUrl;
          return v.webSocketDebuggerUrl;
        }
        fail = new ChromeCheckError(`il Chrome sulla porta ${active.port} non è quello di Salotto (id diverso da quello del suo profilo): non lo comando`, "foreign");
      } catch (e) {
        if ((e as Error).name === "TimeoutError") {
          fail = new ChromeCheckError(`il Chrome di Salotto sulla porta ${active.port} non risponde in tempo`, "slow");
          // Lento, non morto: stesso tentativo con un'attesa più lunga, finché resta tempo.
          if (step + 1 < steps.length && Date.now() < deadline) {
            step++;
            continue;
          }
          break;
        }
        fail = new ChromeCheckError("il file DevToolsActivePort è vecchio (la porta non risponde)", "stale");
      }
    } else fail = new ChromeCheckError("DevToolsActivePort non trovato nel profilo di Salotto", "missing");
    if (++i >= Math.max(1, tries) || Date.now() + 200 > deadline) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (site === REAL_SITE) verifiedBrowser = null;
  site.state.port = null;
  throw fail;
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

/** Il processo esiste e non è uno zombi. */
async function pidAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") return false;
  }
  return !(await platform().processes.isZombie(pid));
}

/** Chi tiene aperto il profilo secondo Chrome stesso (`SingletonLock`, collegamento `<computer>-<pid>`). */
export interface ProfileUser {
  /** 0 se non si sa (altro computer, forma sconosciuta): nel dubbio il profilo si considera in uso. */
  pid: number;
  /** Argomenti del processo (da /proc su Linux, da ps o Get-CimInstance altrove); null se non leggibili. */
  args: string[] | null;
  /** Il processo usa esattamente il profilo dedicato (un solo --user-data-dir, assoluto, stesso percorso vero). */
  ours: boolean;
}

/**
 * Argomenti di un processo da /proc/<pid>/cmdline. Di norma sono separati da NUL, ma Chrome vero, appena partito,
 * riscrive il proprio titolo: lì resta UNA sola stringa con gli argomenti separati da spazi (e quelli che ha
 * aggiunto da sé). In quel caso `title` è la stringa intera e `args` la sua divisione a spazi.
 */
export function parseCmdline(text: string): { args: string[]; title: string | null } {
  const parts = text.split("\0").filter(Boolean);
  if (parts.length === 1 && / --?[a-z]/i.test(parts[0]!)) return { args: parts[0]!.split(" ").filter(Boolean), title: parts[0]! };
  return { args: parts, title: null };
}

async function userDataDirs(cmd: { args: string[]; title: string | null }): Promise<string[]> {
  const dirs: string[] = [];
  if (cmd.title === null) {
    cmd.args.forEach((a, i) => {
      if (a.startsWith("--user-data-dir=")) dirs.push(a.slice("--user-data-dir=".length));
      else if (a === "--user-data-dir" && cmd.args[i + 1] !== undefined) dirs.push(cmd.args[i + 1]!);
    });
    return dirs;
  }
  // Titolo riscritto: un percorso con spazi non si distingue dagli argomenti dopo. Vale il pezzo più lungo
  // (fino al prossimo `--`) che esiste davvero sul disco; se nessuno esiste, il testo fino al primo spazio.
  for (const m of cmd.title.matchAll(/ --user-data-dir[= ]/g)) {
    const words = cmd.title.slice(m.index + m[0].length).split(/ --/, 1)[0]!.split(" ").slice(0, 40);
    let dir = words[0]!;
    if (isAbsolute(dir)) {
      for (let n = words.length; n > 1; n--) {
        const longer = words.slice(0, n).join(" ");
        if (await lstat(longer).catch(() => null)) {
          dir = longer;
          break;
        }
      }
    }
    dirs.push(dir);
  }
  return dirs;
}

/**
 * Il profilo `profile` (percorso vero) è in uso da un processo vivo? null se no: nessun `SingletonLock`, oppure
 * lock rimasto da un processo morto, oppure pid ormai di un programma che non apre profili Chrome.
 */
export async function profileUser(profile: string): Promise<ProfileUser | null> {
  const target = await readlink(join(profile, "SingletonLock")).catch(() => null);
  if (target === null) return platform().processes.profileLockHasPid ? null : profileUserFromProcesses(profile);
  const m = /^(.+)-(\d+)$/.exec(target);
  if (!m || m[1] !== hostname()) return { pid: 0, args: null, ours: false };
  const pid = Number(m[2]);
  if (pid <= 1 || pid === process.pid || !(await pidAlive(pid))) return null;
  const cmd = await platform().processes.commandLine(pid).then((t) => (t === null ? null : parseCmdline(t)), () => null);
  if (!cmd) return { pid, args: null, ours: false };
  const dirs = await userDataDirs(cmd);
  if (dirs.length === 0) return null; // pid riusato da un altro programma: il lock è vecchio
  const ours = dirs.length === 1 && isAbsolute(dirs[0]!) && (await realpath(dirs[0]!).catch(() => null)) === profile;
  return { pid, args: cmd.args, ours };
}

/**
 * Windows: il profilo non ha un `SingletonLock` con il pid. Si cercano i processi principali di Chrome con
 * esattamente questo `--user-data-dir`. Gli argomenti non si restituiscono (args null): così un Chrome trovato
 * qui non viene mai chiuso da Salotto, si mostra solo il messaggio sulla TV.
 */
async function profileUserFromProcesses(profile: string): Promise<ProfileUser | null> {
  const procs = await platform().processes.chromeProcesses().catch(() => []);
  const hit = procs.find((p) => usesProfile(p.commandLine, profile, true));
  return hit ? { pid: hit.pid, args: null, ours: true } : null;
}

/** Il Chrome di una versione precedente di Salotto: profilo dedicato ma senza porta 0, quindi senza DevToolsActivePort. */
function isOldSalottoChrome(u: ProfileUser): boolean {
  return u.ours && !!u.args && !u.args.includes("--remote-debugging-port=0");
}

/**
 * Chiude il Chrome di una versione precedente (SIGTERM, chiusura ordinata). Subito prima del segnale si ricontrolla
 * che il processo sia lo stesso e usi esattamente il profilo dedicato; si aspetta che esca fino a `waitMs`.
 */
async function closeOldChrome(profile: string, user: ProfileUser, waitMs: number): Promise<boolean> {
  const again = await profileUser(profile);
  if (!again || again.pid !== user.pid || !isOldSalottoChrome(again)) return false;
  try {
    process.kill(user.pid, "SIGTERM");
  } catch {
    return false;
  }
  for (const end = Date.now() + waitMs; Date.now() < end; ) {
    if (!(await pidAlive(user.pid))) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !(await pidAlive(user.pid));
}

/**
 * Prepara il profilo dedicato. Prima si VALIDA tutto (percorso assoluto o relativo alla cartella dati, dentro la
 * cartella dati e diverso da essa, anche nei percorsi veri): solo dopo si creano le cartelle e si fa chmod, e solo
 * sul percorso risolto, così nessun permesso fuori dalla cartella dati viene mai toccato.
 * Il file della porta rimasto da un avvio precedente si toglie, ma mai mentre un processo vivo tiene il profilo.
 */
export async function prepareProfile(site: Pick<BrowserSite, "profile" | "dataDir"> = REAL_SITE): Promise<string> {
  const { profile, dataDir } = await checkProfile(site.profile, site.dataDir);
  await ensurePrivateDir(dataDir);
  if (!(await lstat(profile).catch(() => null))) await mkdir(profile, { recursive: true, mode: 0o700 }); // nuovo: nessun collegamento da seguire
  const real = await resolveProfile(profile, dataDir);
  await chmod(real, 0o700).catch(() => {});
  if (!(await profileUser(real))) await unlink(join(real, "DevToolsActivePort")).catch(() => {});
  return real;
}

/**
 * Lancia Chrome col profilo dedicato. Niente headless, nessun flag che
 * tocca le estensioni: gli adblocker restano quelli installati a mano.
 * Il profilo di tutti i giorni (~/.config/google-chrome) non viene mai usato.
 */
let onLaunchedExit: (() => void) | null = null;

export async function launchChrome(): Promise<void> {
  const profile = await prepareProfile();
  const args = [
    `--user-data-dir=${profile}`,
    // Porta 0 = una porta libera scelta dal sistema; Chrome la scrive in DevToolsActivePort nel profilo
    // (con una porta fissa non scrive quel file, e senza il file l'identità non si può verificare).
    "--remote-debugging-port=0",
    `--remote-debugging-address=${DEBUG_HOST}`,
    // Argomenti propri del sistema (su Linux: password-store=basic e ozone, vedi src/platform/linux.ts).
    ...platform().chromeArgs,
    "--start-fullscreen",
    "--no-first-run",
    "--no-default-browser-check",
    TV_URL,
  ];
  const child = spawn(CHROME_BIN, args, { detached: true, stdio: "ignore" });
  // Se il processo lanciato si chiude (o non parte), l'attesa dell'avvio lento finisce subito.
  const ended = () => onLaunchedExit?.();
  child.on("error", (e) => (console.error(`[chrome] avvio fallito (${CHROME_BIN}): ${e.message}`), ended()));
  child.on("exit", ended);
  child.unref();
}

/**
 * Se il Chrome di Salotto è già su (anche partito prima di questo avvio di Salotto), si riaggancia: si legge
 * DevToolsActivePort e si verifica l'id. Se non si verifica ma il profilo è tenuto da un processo vivo, NON se ne
 * lancia un secondo (Chrome lo passerebbe a quello già aperto): se è il Chrome di una versione precedente di Salotto
 * (profilo dedicato, niente porta 0) lo si chiude e si rilancia; altrimenti errore "Chiudi Chrome di Salotto e riavvia".
 * Se nessuno tiene il profilo lo lancia (porta 0) e aspetta il file fino a circa 5 s.
 * In ogni caso dice "ok" solo dopo la verifica d'identità; il motivo del rifiuto resta in `lastChromeError`.
 */
export async function ensureChrome(site: BrowserSite = REAL_SITE, launch: () => Promise<void> = launchChrome, tries: number = LAUNCH_TRIES, closeWaitMs = 8_000): Promise<boolean> {
  lastChromeError = null;
  let first: Error;
  try {
    await verifyBrowser(site, 1);
    return true;
  } catch (e) {
    first = e as Error;
  }
  try {
    // Chrome avviato da noi poco fa e non ancora pronto (PC appena acceso, carico alto): si aspetta ancora,
    // senza lanciarne un secondo e senza dire di chiuderlo.
    const since = launchedAt.get(site);
    const grace = site.startupGraceMs ?? STARTUP_GRACE_MS;
    if (since !== undefined && Date.now() - since < grace) {
      const left = grace - (Date.now() - since);
      try {
        await verifyBrowser(site, tries, Math.min(left, site.budgetMs ?? LAUNCH_WAIT_MS));
        return true;
      } catch {
        throw new Error(`Chrome di Salotto è in avvio da ${Math.round((Date.now() - since) / 1000)} s e non risponde ancora: riprovo da solo`);
      }
    }
    launchedAt.delete(site);
    const profile = await resolveProfile(site.profile, site.dataDir).catch(() => null);
    const user = profile ? await profileUser(profile) : null;
    if (user) {
      if (!isOldSalottoChrome(user)) {
        throw new Error(`Chrome di Salotto è già aperto${user.pid ? ` (pid ${user.pid})` : ""} ma non si lascia verificare (${first.message}): non ne apro un secondo. ${CLOSE_AND_RESTART}`);
      }
      console.warn(`[chrome] il Chrome di Salotto (pid ${user.pid}) è di una versione precedente, senza DevToolsActivePort: lo chiudo`);
      if (!(await closeOldChrome(profile!, user, closeWaitMs))) throw new Error(`il Chrome di Salotto di una versione precedente (pid ${user.pid}) non si chiude. ${CLOSE_AND_RESTART}`);
    }
    console.log("[chrome] non attivo, lo lancio col profilo dedicato");
    await launch();
    const at = Date.now();
    launchedAt.set(site, at);
    if (launch === launchChrome) onLaunchedExit = () => { if (launchedAt.get(site) === at) launchedAt.delete(site); };
    try {
      await verifyBrowser(site, tries, site.budgetMs ?? LAUNCH_WAIT_MS);
    } catch (e) {
      throw new Error(`Chrome di Salotto non ha risposto entro ${Math.round((Date.now() - at) / 1000)} s dall'avvio (${(e as Error).message}): riprovo da solo`);
    }
    launchedAt.delete(site);
    return true;
  } catch (e) {
    lastChromeError = (e as Error).message;
    console.error(`[chrome] ${lastChromeError}`);
    return false;
  }
}

/** Perché l'ultimo `ensureChrome()` ha detto no (null se è andato bene). */
export let lastChromeError: string | null = null;

export interface WatchOptions {
  site?: BrowserSite;
  launch?: () => Promise<void>;
  /** Pausa tra due controlli quando va tutto bene (5 s); se fallisce raddoppia, fino a 12 volte tanto. */
  everyMs?: number;
}

/**
 * Tiene d'occhio il Chrome di Salotto: il primo controllo è subito, poi ogni 5 s. Se manca lo rilancia (pausa
 * crescente fino a 60 s se non riesce). Parte comunque, anche se il primo tentativo fallisce: appena il problema
 * si risolve `onChange(true)` arriva senza riavviare Salotto. `onChange` riceve ogni cambio di stato o di motivo.
 */
export function watchChrome(onChange: (ok: boolean, why: string | null) => void = () => {}, opts: WatchOptions = {}): () => void {
  const site = opts.site ?? REAL_SITE;
  const every = opts.everyMs ?? 5_000;
  let delay = every;
  let timer: NodeJS.Timeout;
  let stopped = false;
  let last: string | undefined;
  const tick = async () => {
    if (stopped) return;
    const ok = await ensureChrome(site, opts.launch ?? launchChrome);
    if (stopped) return;
    const why = ok ? null : (lastChromeError ?? "Chrome non disponibile");
    const now = ok ? "ok" : `ko:${why}`;
    if (now !== last) {
      last = now;
      onChange(ok, why);
    }
    delay = ok ? every : Math.min(delay * 2, every * 12);
    timer = setTimeout(tick, delay);
  };
  timer = setTimeout(tick, 0);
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

/** La scheda è quella comandata da Salotto? Finché non ne ha riconosciuta una, vale qualunque scheda. */
export function isManagedTab(id: string): boolean {
  return managedId === null || managedId === id;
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

/** Indirizzo della pagina aperta nella scheda, letto dal browser (non dalla pagina). Null se non si riesce. */
export async function currentUrl(): Promise<string | null> {
  const h = (await cdp("Page.getNavigationHistory")) as { currentIndex?: number; entries?: Array<{ url?: string }> };
  const u = h.entries?.[h.currentIndex ?? -1]?.url;
  return typeof u === "string" ? u : null;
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
