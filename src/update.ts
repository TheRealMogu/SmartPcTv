/**
 * Aggiornamento dalle impostazioni TV. Solo su richiesta, solo da "Questo PC" (vedi routes/update.ts).
 *
 * Due tempi: `check()` guarda cosa c'è di nuovo su origin senza toccare i file; `start()` installa esattamente
 * il commit mostrato e confermato. Mai merge, reset o cambio di branch: per poter lasciare tutto com'era
 * le dipendenze nuove si preparano in una cartella a parte PRIMA di spostare il branch, e il `pull` è l'ultima cosa
 * che può fallire. Solo execFile con elenco di argomenti; nessun valore arriva dal client (il commit si confronta e basta).
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { CONFIG_DIR } from "./config.js";
import { atomicWrite } from "./fsutil.js";
import { platform } from "./platform/index.js";
import type { ServiceControl } from "./platform/types.js";
export { SYSTEMCTL, serviceUnit } from "./platform/linux.js";

const execFileAsync = promisify(execFile);

/** Percorsi stabili per sistema (su Linux sempre quelli in /usr/bin, mai quelli di fnm). */
const TOOLS = platform().tools();
for (const w of TOOLS.warnings) console.warn(`[aggiornamento] ${w}`);
export const GIT = TOOLS.git;
/** Node e npm di sistema, mai quelli di fnm. */
export const NODE = TOOLS.node;
export const NPM = TOOLS.npm;
/** Cartella di lavoro dentro il repository (ignorata da git): stesso disco, quindi lo scambio è un rename. */
export const STAGE = ".aggiornamento";

export type Runner = (bin: string, args: string[], opts: { cwd: string; timeout: number }) => Promise<string>;

/** Passa solo ciò che serve: niente PATH di fnm, GIT_*, NODE_OPTIONS o npm_config_* ereditati. */
const KEEP_ENV = [...TOOLS.keepEnv, "HOME", "USER", "LOGNAME", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK", "http_proxy", "https_proxy", "no_proxy", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"];
export function cleanEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { PATH: TOOLS.path, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
  for (const k of KEEP_ENV) if (env[k] !== undefined) out[k] = env[k];
  return out;
}

export const runner: Runner = async (bin, args, { cwd, timeout }) => (await execFileAsync(bin, args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, env: cleanEnv() })).stdout;


const STEPS = [
  ["cartella", "Controllo della cartella"],
  ["scarica", "Ricerca su origin"],
  ["novita", "Modifiche nuove"],
  ["dipendenze", "Dipendenze"],
  ["applica", "Installazione"],
  ["riavvio", "Riavvio di Salotto"],
] as const;
type StepId = (typeof STEPS)[number][0];
export type StepState = "todo" | "run" | "ok" | "skip" | "fail";
export interface Step {
  id: StepId;
  label: string;
  state: StepState;
  detail: string;
}
export type Phase = "idle" | "checking" | "ready" | "uptodate" | "applying" | "restarting" | "done" | "failed";
export interface UpdateState {
  phase: Phase;
  branch: string;
  /** Commit che verrebbe installato: la conferma deve riportare lo stesso. */
  target: string;
  count: number;
  /** Titoli dei commit nuovi, dal più recente (al massimo 100). */
  commits: string[];
  steps: Step[];
  error: string;
}
const MAX_TITLES = 100;
const SHA = /^[0-9a-f]{40,64}$/;

const fresh = (phase: Phase): UpdateState => ({ phase, branch: "", target: "", count: 0, commits: [], steps: STEPS.map(([id, label]) => ({ id, label, state: "todo", detail: "" })), error: "" });

/** Errore con un testo già pronto per la TV. */
class Stop extends Error {}

/** La riga utile di un errore di git, npm o systemctl, senza eventuali credenziali negli indirizzi. */
export function explain(e: unknown): string {
  if (e instanceof Stop) return e.message;
  const x = e as { killed?: boolean; stderr?: string; message?: string };
  if (x.killed) return "tempo scaduto";
  const lines = (x.stderr ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /^(fatal|error|npm (error|ERR!)(?! code))\b/.test(l));
  // "…would be overwritten by merge:" da sola non dice quale file: si aggiunge la riga dopo.
  const line = (at >= 0 ? (lines[at]!.endsWith(":") && lines[at + 1] ? `${lines[at]} ${lines[at + 1]}` : lines[at]) : lines.at(-1)) ?? x.message?.split("\n")[0] ?? "errore sconosciuto";
  return line.replace(/\/\/[^/\s@]+@/g, "//").slice(0, 200);
}

export interface UpdaterOptions {
  root?: string;
  /** File che ricorda l'aggiornamento attraverso il riavvio. */
  marker?: string;
  run?: Runner;
  unit?: () => string | null;
  /** Il servizio del sistema (systemd utente, launchd, Utilità di pianificazione). */
  service?: ServiceControl;
  /** Uscita del processo, quando il riavvio lo fa il supervisore (Windows). */
  exit?: (code: number) => void;
  /** Attesa prima del riavvio: la TV fa in tempo a mostrare l'ultimo passo. */
  restartDelayMs?: number;
  /** Se dopo questo tempo il processo è ancora vivo, il riavvio non è avvenuto. */
  restartTimeoutMs?: number;
}

export class Updater {
  private s: UpdateState = fresh("idle");
  private before = "";
  private notice: string | null = null;
  private readonly root: string;
  private readonly marker: string;
  private readonly exec: Runner;
  private readonly unit: () => string | null;
  private readonly service: ServiceControl;
  private readonly exit: (code: number) => void;
  private readonly restartDelayMs: number;
  private readonly restartTimeoutMs: number;
  /** Il lavoro in corso (per le prove). */
  done: Promise<void> = Promise.resolve();

  constructor(o: UpdaterOptions = {}) {
    this.root = o.root ?? join(dirname(fileURLToPath(import.meta.url)), "..");
    this.marker = o.marker ?? join(CONFIG_DIR, "aggiornamento.json");
    this.exec = o.run ?? runner;
    this.service = o.service ?? platform().service;
    this.unit = o.unit ?? (() => this.service.current());
    this.exit = o.exit ?? ((code) => process.exit(code));
    this.restartDelayMs = o.restartDelayMs ?? 2500;
    this.restartTimeoutMs = o.restartTimeoutMs ?? 120_000;
  }

  state(): UpdateState {
    return structuredClone(this.s);
  }

  private get busy(): boolean {
    return ["checking", "applying", "restarting"].includes(this.s.phase);
  }

  /** All'avvio: se ci si è appena riavviati per un aggiornamento, l'esito va detto sulla TV. */
  async load(): Promise<void> {
    let m: { target?: unknown; count?: unknown };
    try {
      m = JSON.parse(await readFile(this.marker, "utf8"));
    } catch {
      return; // nessun aggiornamento in sospeso
    }
    await rm(this.marker, { force: true }).catch(() => {});
    const head = await this.git("rev-parse", "HEAD").catch(() => "");
    const n = Number(m?.count) || 0;
    if (head && head === m?.target) {
      this.s = fresh("done");
      this.s.count = n;
      for (const x of this.s.steps) x.state = "ok";
      this.notice = `Salotto aggiornato: ${plural(n)} e riavvio riuscito`;
    } else {
      this.notice = "Salotto è ripartito, ma la versione non è quella attesa: controlla la cartella dal PC";
    }
  }

  /** L'esito da mostrare una volta sola dopo il riavvio. */
  takeNotice(): string | null {
    const n = this.notice;
    this.notice = null;
    return n;
  }

  /** Cerca le novità (`git fetch`): non cambia nessun file. false = c'è già un lavoro in corso. */
  check(): boolean {
    if (this.busy) return false;
    this.s = fresh("checking");
    this.done = this.guard(() => this.doCheck());
    return true;
  }

  /** Installa il commit mostrato. `target` deve essere quello della ricerca appena fatta. */
  start(target: unknown): "ok" | "busy" | "stale" {
    if (this.busy) return "busy";
    if (this.s.phase !== "ready" || typeof target !== "string" || target !== this.s.target) return "stale";
    this.s.phase = "applying";
    this.done = this.guard(() => this.doApply());
    return "ok";
  }

  private async guard(job: () => Promise<void>): Promise<void> {
    try {
      await job();
    } catch (e) {
      const why = explain(e);
      const step = this.s.steps.find((x) => x.state === "run");
      if (step) Object.assign(step, { state: "fail", detail: why });
      this.s.error ||= why;
      this.s.phase = "failed";
      console.error(`[aggiornamento] ${step?.id ?? "?"}: ${why}`);
    }
  }

  private git(...args: string[]): Promise<string> {
    return this.exec(GIT, args, { cwd: this.root, timeout: args[0] === "fetch" ? 90_000 : 30_000 }).then((x) => x.trim());
  }

  private async step(id: StepId, job: () => Promise<{ state?: StepState; detail?: string } | void>): Promise<void> {
    const x = this.s.steps.find((y) => y.id === id)!;
    Object.assign(x, { state: "run", detail: "" });
    const r = await job();
    Object.assign(x, { state: r?.state ?? "ok", detail: r?.detail ?? "" });
  }

  /** Servizio raggiungibile e nessun file tracciato modificato. Ritorna il nome del servizio. */
  private async preflight(): Promise<string> {
    const unit = this.unit();
    if (!unit) throw new Stop("Salotto non è stato avviato come servizio: aprilo dall'icona e riprova");
    const check = this.service.checkCommand(unit);
    if (check) await this.exec(check.bin, check.args, { cwd: this.root, timeout: 10_000 });
    if (await this.git("status", "--porcelain", "--untracked-files=no")) throw new Stop("Ci sono modifiche locali nella cartella di Salotto: l'aggiornamento non parte");
    return unit;
  }

  private async branch(): Promise<string> {
    return this.git("symbolic-ref", "--quiet", "--short", "HEAD").catch(() => {
      throw new Stop("La cartella non è su un branch: l'aggiornamento non parte");
    });
  }

  private async doCheck(): Promise<void> {
    await this.step("cartella", async () => {
      await this.preflight();
      this.s.branch = await this.branch();
      this.before = await this.git("rev-parse", "HEAD");
      return { detail: `Nessuna modifica locale, branch ${this.s.branch}` };
    });
    const remote = `refs/remotes/origin/${this.s.branch}`;
    // Sempre e solo `origin`, com'è già configurato nel repository, e solo il branch attuale.
    await this.step("scarica", async () => void (await this.git("fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${this.s.branch}:${remote}`)));
    await this.step("novita", async () => {
      const target = await this.git("rev-parse", "--verify", `${remote}^{commit}`);
      if (!SHA.test(target)) throw new Stop("Risposta inattesa da git");
      const count = Number(await this.git("rev-list", "--count", `HEAD..${target}`));
      if (!count) {
        this.s.phase = "uptodate";
        return { detail: "Nessuna: Salotto è aggiornato" };
      }
      if (Number(await this.git("rev-list", "--count", `${target}..HEAD`))) throw new Stop("Qui ci sono commit che su origin mancano: serve un aggiornamento a mano");
      this.s.commits = (await this.git("log", "--format=%s", `--max-count=${MAX_TITLES}`, `HEAD..${target}`)).split("\n").map((t) => t.slice(0, 200));
      this.s.count = count;
      this.s.target = target;
      return { detail: plural(count) };
    });
    if (this.s.phase === "checking") this.s.phase = "ready";
  }

  private async doApply(): Promise<void> {
    const { target } = this.s;
    const stage = join(this.root, STAGE);
    const live = join(this.root, "node_modules");
    const next = join(stage, "node_modules");
    const old = join(stage, "node_modules.vecchio");
    let unit = "";
    let swapped = false;
    try {
      // Tra la ricerca e la conferma può essere passato del tempo: si ricontrolla.
      await this.step("cartella", async () => {
        unit = await this.preflight();
        if ((await this.branch()) !== this.s.branch || (await this.git("rev-parse", "HEAD")) !== this.before) throw new Stop("La cartella è cambiata dopo la ricerca: cerca di nuovo");
        return { detail: `Nessuna modifica locale, branch ${this.s.branch}` };
      });
      await rm(stage, { recursive: true, force: true });
      let deps = false;
      await this.step("dipendenze", async () => {
        deps = (await this.git("diff", "--name-only", "HEAD", target, "--", "package-lock.json")) !== "";
        if (!deps) return { state: "skip", detail: "Non sono cambiate" };
        await this.prepareDeps(stage, target);
        return { detail: "Preparate con npm ci" };
      });
      await this.step("applica", async () => {
        if (deps) {
          await rename(live, old);
          swapped = true;
          await rename(next, live);
        }
        // Dal repository stesso, già scaricato: si installa il commit confermato, non uno arrivato nel frattempo.
        await this.git("pull", "--ff-only", "--quiet", ".", target);
        if ((await this.git("rev-parse", "HEAD")) !== target) throw new Stop("La versione installata non è quella attesa");
        swapped = false;
        return { detail: plural(this.s.count) };
      });
    } catch (e) {
      if (swapped) {
        try {
          await rm(live, { recursive: true, force: true });
          await rename(old, live);
        } catch (x) {
          this.s.error = `${explain(e)}. Le dipendenze di prima sono in ${STAGE}/node_modules.vecchio: rimettile a mano`;
          console.error(`[aggiornamento] ripristino delle dipendenze: ${(x as Error).message}`);
          throw e; // la cartella di lavoro resta: contiene l'unica copia
        }
      }
      await rm(stage, { recursive: true, force: true }).catch(() => {});
      this.s.error = "Aggiornamento non riuscito. Nulla è cambiato: resta la versione di prima";
      throw e;
    }
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    await this.restart(unit);
  }

  private async prepareDeps(stage: string, target: string): Promise<void> {
    const v = /^v(\d+)\./.exec((await this.exec(NODE, ["--version"], { cwd: this.root, timeout: 10_000 })).trim());
    if (!v || Number(v[1]) < 22) throw new Stop(`Serve Node 22 o più recente in ${NODE}`);
    await mkdir(stage, { mode: 0o700 });
    const files = (await this.git("ls-tree", "--name-only", target, "--", "package.json", "package-lock.json", ".npmrc")).split("\n").filter(Boolean);
    for (const f of files) await writeFile(join(stage, f), `${await this.git("show", `${target}:${f}`)}\n`);
    // Servono anche le dipendenze di sviluppo: Salotto parte con tsx.
    await this.exec(NODE, [NPM, "ci", "--include=dev", "--no-audit", "--no-fund"], { cwd: stage, timeout: 10 * 60_000 });
  }

  private async restart(unit: string): Promise<void> {
    await this.step("riavvio", async () => {
      this.s.phase = "restarting";
      try {
        await atomicWrite(this.marker, JSON.stringify({ target: this.s.target, count: this.s.count }));
        await new Promise((r) => setTimeout(r, this.restartDelayMs));
        const how = this.service.restart(unit);
        if ("exitCode" in how) {
          // Windows: il supervisore riconosce il codice e fa ripartire Salotto.
          this.exit(how.exitCode);
        } else {
          // systemd (o launchd) ferma tutto il servizio, anche il comando lanciato qui: terminato da SIGTERM
          // (non dal nostro limite di tempo) = riavvio iniziato.
          await this.exec(how.bin, how.args, { cwd: this.root, timeout: 10_000 }).catch((e: { killed?: boolean; signal?: string }) => {
            if (e.signal !== "SIGTERM" || e.killed) throw e;
          });
        }
        // Da qui systemd ferma questo processo: chi arriva in fondo all'attesa non è stato riavviato.
        await new Promise((r) => setTimeout(r, this.restartTimeoutMs).unref());
        throw new Stop("il servizio non si è riavviato");
      } catch (e) {
        await rm(this.marker, { force: true }).catch(() => {});
        this.s.error = `Versione nuova installata, ma il riavvio non è riuscito (${explain(e)}). Esci da Salotto e riaprilo`;
        throw e;
      }
    });
  }
}

const plural = (n: number) => `${n} ${n === 1 ? "modifica nuova" : "modifiche nuove"}`;
