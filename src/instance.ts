import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { link, mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/**
 * Dove sta il file di blocco. Su Linux è sempre `$XDG_RUNTIME_DIR` oppure `/tmp` (com'era prima del
 * livello piattaforme): `TMPDIR` non conta, altrimenti due avvii con ambienti diversi avrebbero lock diversi.
 */
export function lockFilePath(env: NodeJS.ProcessEnv = process.env, plat: string = process.platform, tmp: string = tmpdir()): string {
  return join(env.XDG_RUNTIME_DIR ?? (plat === "linux" ? "/tmp" : tmp), "salotto.lock");
}

export const LOCK_FILE = lockFilePath();

/** Contenuto del lock: chi lo ha preso (pid), un codice casuale suo, e quando è partito quel processo (se il sistema lo dice). */
export interface LockInfo {
  pid: number;
  token: string;
  start: string | null;
}

export type Verdict = "salotto" | "other" | "gone" | "unknown";

/** Come si guarda un processo. Sostituibile nelle prove. */
export interface Inspector {
  /** Istante di avvio del processo, in un formato che cambia se il pid viene riusato; null se non disponibile. */
  startTime(pid: number): Promise<string | null>;
  /** Il processo esiste e la sua riga di comando è quella di Salotto? */
  verdict(pid: number): Promise<Verdict>;
}

const LOOKS_LIKE_SALOTTO = /main\.ts|salotto/i;

function run(file: string, args: string[]): Promise<string | null> {
  return new Promise((res) => {
    execFile(file, args, { timeout: 4000, windowsHide: true }, (err, out) => res(err ? null : String(out)));
  });
}

function alive(pid: number): "yes" | "no" {
  try {
    process.kill(pid, 0);
    return "yes";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM" ? "yes" : "no";
  }
}

export const realInspector: Inspector = {
  async startTime(pid) {
    if (process.platform === "linux") {
      try {
        // Campo 22 di /proc/PID/stat: avvio in tick dal boot. Il nome del processo (campo 2) può contenere spazi: si parte dopo l'ultima ")".
        const stat = await readFile(`/proc/${pid}/stat`, "utf8");
        return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
      } catch {
        return null;
      }
    }
    if (process.platform === "darwin") return (await run("ps", ["-p", String(pid), "-o", "lstart="]))?.trim() || null;
    if (process.platform === "win32") {
      const out = await run("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`]);
      return out?.trim() || null;
    }
    return null;
  },
  async verdict(pid) {
    if (alive(pid) === "no") return "gone";
    let cmd: string | null = null;
    if (process.platform === "linux") cmd = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => null);
    else if (process.platform === "darwin") cmd = await run("ps", ["-p", String(pid), "-o", "command="]);
    else if (process.platform === "win32") {
      cmd = await run("powershell.exe", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]);
    }
    if (cmd === null) return alive(pid) === "no" ? "gone" : "unknown";
    if (cmd.trim() === "") return "unknown";
    return LOOKS_LIKE_SALOTTO.test(cmd) ? "salotto" : "other";
  },
};

export type LockResult =
  | { ok: true; token: string; release: () => Promise<void>; releaseSync: () => void }
  | { ok: false; pid: number };

function parse(text: string): LockInfo | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t);
    if (j && typeof j === "object" && Number.isInteger(j.pid) && typeof j.token === "string") return { pid: j.pid, token: j.token, start: typeof j.start === "string" ? j.start : null };
  } catch {
    /* forse il vecchio formato: solo il pid */
  }
  const pid = /^\d+$/.test(t) ? Number.parseInt(t, 10) : NaN;
  return Number.isInteger(pid) ? { pid, token: "", start: null } : null;
}

/** Il lock descritto è di un'istanza ancora viva? Un pid riusato da un altro programma non conta. */
async function holderIsRunning(info: LockInfo, me: number, insp: Inspector): Promise<boolean> {
  if (info.pid === me) return false; // il mio stesso pid con un altro codice: resto di una vita precedente
  const v = await insp.verdict(info.pid);
  if (v === "gone" || v === "other") return false;
  if (info.start !== null) {
    const now = await insp.startTime(info.pid);
    if (now !== null && now !== info.start) return false; // stesso pid, processo diverso
  }
  return true; // "salotto" o "unknown": nel dubbio non si prende il posto
}

/** Operazioni sul filesystem che servono al lock. Sostituibili nelle prove (per simulare un filesystem senza link()). */
export interface LockFs {
  link: (existing: string, created: string) => Promise<void>;
}
const realFs: LockFs = { link };

/** link() non supportato da questo filesystem (condivisioni di rete, FAT, alcuni contenitori). */
const NO_LINK = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS", "EMLINK"]);

/**
 * Crea `file` solo se non esiste, già completo. Con link() da un file pronto (atomico). Se il filesystem non lo
 * permette, ripiego: creazione esclusiva (O_EXCL) con scrittura subito dopo; chi legge nel frattempo un file
 * ancora vuoto aspetta e rilegge invece di scambiarlo per vecchio (vedi `readSettled`).
 */
async function createExclusive(fs: LockFs, src: string, file: string, body: string): Promise<"ok" | "exists"> {
  try {
    await fs.link(src, file);
    return "ok";
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code === "EEXIST") return "exists";
    if (!NO_LINK.has(code)) throw e;
  }
  try {
    await writeFile(file, body, { flag: "wx", mode: 0o600 });
    return "ok";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return "exists";
    throw e;
  }
}

/** Un lock vuoto o illeggibile più giovane di così può essere in scrittura: è occupato, non si ruba. */
const YOUNG_MS = 5000;

/**
 * Legge il lock. Se è illeggibile ma giovane (ripiego O_EXCL: l'altro avvio lo ha creato e sta per scriverlo)
 * aspetta e rilegge per circa un secondo. `busy`: ancora illeggibile e giovane = occupato da qualcuno che non si
 * riesce a identificare, non si ruba. Illeggibile e vecchio = rovinato: lo si tratta come vecchio.
 */
async function readSettled(file: string): Promise<{ text: string | null; busy: boolean }> {
  for (let i = 0; ; i++) {
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null || parse(text)) return { text, busy: false };
    const age = Date.now() - (await stat(file).then((s) => s.mtimeMs).catch(() => 0));
    if (age > YOUNG_MS) return { text, busy: false };
    if (i >= 20) return { text, busy: true };
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * File di servizio rimasti da un avvio morto a metà (nomi inconfondibili, più vecchi di un minuto).
 * I `.vecchio` e i `.conservato` vengono dalle versioni precedenti (spostamento con rename): i primi si puliscono,
 * i secondi (lock altrui non rimessi a posto) non si toccano mai.
 */
async function sweepOrphans(file: string): Promise<void> {
  const base = basename(file);
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.[0-9a-f]{24}\\.(tmp|vecchio)$`);
  for (const name of await readdir(dirname(file)).catch(() => [] as string[])) {
    if (!re.test(name)) continue;
    const full = join(dirname(file), name);
    const age = Date.now() - (await stat(full).then((s) => s.mtimeMs).catch(() => Date.now()));
    if (age > 60_000) await unlink(full).catch(() => {});
  }
}

/** La presa per togliere un lock vecchio: se chi la teneva è morto, dopo questo tempo si considera abbandonata. */
const TAKEOVER_STALE_MS = 10_000;

/**
 * Toglie il lock vecchio `text` se è ancora quello. Una sola "presa" alla volta (`<lock>.presa`, creata in modo
 * atomico come il lock): chi la tiene rilegge il file e lo toglie solo se è identico a quello giudicato vecchio
 * (il codice casuale lo rende unico). Senza presa non si toglie nulla, si riprova.
 * Prima il lock si spostava con rename() senza presa: un avvio lento poteva spostare via il lock appena creato
 * da un altro, e nell'istante in cui mancava un terzo ne creava uno suo (due istanze).
 */
async function removeIfUnchanged(fs: LockFs, file: string, tmp: string, text: string, body: string): Promise<void> {
  const takeover = `${file}.presa`;
  await writeFile(tmp, body, { flag: "wx" });
  let got: "ok" | "exists";
  try {
    got = await createExclusive(fs, tmp, takeover, body);
  } finally {
    await unlink(tmp).catch(() => {});
  }
  if (got === "exists") {
    const age = Date.now() - (await stat(takeover).then((s) => s.mtimeMs).catch(() => Date.now()));
    if (age > TAKEOVER_STALE_MS) await unlink(takeover).catch(() => {}); // abbandonata da un avvio morto
    else await new Promise((r) => setTimeout(r, 25));
    return;
  }
  try {
    const now = await readFile(file, "utf8").catch(() => null);
    if (now === text) await unlink(file).catch(() => {});
  } finally {
    const still = await readFile(takeover, "utf8").catch(() => null);
    if (still === body) await unlink(takeover).catch(() => {});
  }
}

/**
 * Istanza unica. Il file nasce già completo: si scrive un file temporaneo con pid e codice
 * e lo si collega al nome del lock con link() (atomico: o c'è già, o è nostro per intero,
 * mai mezzo scritto). Dove link() non c'è si ripiega su O_EXCL. Se il lock c'è ma il suo proprietario
 * non esiste più (o il pid è stato riusato da un altro programma) si toglie e si riprova.
 */
export async function acquireLock(file: string = LOCK_FILE, pid: number = process.pid, insp: Inspector = realInspector, fs: LockFs = realFs): Promise<LockResult> {
  await mkdir(dirname(file), { recursive: true });
  await sweepOrphans(file);
  const token = randomBytes(12).toString("hex");
  const mine: LockInfo = { pid, token, start: await insp.startTime(pid) };
  const tmp = `${file}.${token}.tmp`;
  const body = JSON.stringify(mine);
  const releaseSync = () => {
    // Si toglie solo se il lock è ancora nostro: un altro avvio potrebbe averlo ripreso dopo uno scambio.
    try {
      const cur = parse(readFileSync(file, "utf8"));
      if (cur?.token === token) unlinkSync(file);
    } catch {
      /* già tolto */
    }
  };
  const ok: LockResult = {
    ok: true,
    token,
    release: async () => releaseSync(),
    releaseSync,
  };
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      await writeFile(tmp, body, { flag: "wx" });
      let made: "ok" | "exists";
      try {
        made = await createExclusive(fs, tmp, file, body);
      } finally {
        await unlink(tmp).catch(() => {});
      }
      if (made === "ok") return ok;
      const { text, busy } = await readSettled(file);
      if (text === null) continue; // sparito nel frattempo: si riprova
      if (busy) return { ok: false, pid: 0 }; // creato proprio adesso da un altro avvio, non ancora leggibile
      const info = parse(text);
      if (info && (await holderIsRunning(info, pid, insp))) return { ok: false, pid: info.pid };
      // Vecchio o illeggibile: si toglie, ma solo sotto la "presa" (esclusiva) e solo se il file è ancora
      // esattamente quello giudicato vecchio. Così un lock appena creato da un altro avvio non si tocca mai.
      await removeIfUnchanged(fs, file, tmp, text, body);
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
  throw new Error(`non riesco a prendere il lock ${file}`);
}
