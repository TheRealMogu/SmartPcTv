import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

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

/**
 * Istanza unica. Il file nasce già completo: si scrive un file temporaneo con pid e codice
 * e lo si collega al nome del lock con link() (atomico: o c'è già, o è nostro per intero,
 * mai mezzo scritto). Se il lock c'è ma il suo proprietario non esiste più (o il pid è
 * stato riusato da un altro programma) si toglie e si riprova.
 */
export async function acquireLock(file: string = LOCK_FILE, pid: number = process.pid, insp: Inspector = realInspector): Promise<LockResult> {
  await mkdir(dirname(file), { recursive: true });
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
    for (let attempt = 0; attempt < 5; attempt++) {
      await writeFile(tmp, body, { flag: "wx" });
      try {
        await link(tmp, file);
        return ok;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      } finally {
        await unlink(tmp).catch(() => {});
      }
      const text = await readFile(file, "utf8").catch(() => null);
      if (text === null) continue; // sparito nel frattempo: si riprova
      const info = parse(text);
      if (info && (await holderIsRunning(info, pid, insp))) return { ok: false, pid: info.pid };
      // Vecchio o illeggibile. Si sposta con un nome nostro e si controlla che fosse proprio quello:
      // se nel frattempo un altro avvio ne ha messo uno nuovo, lo si rimette e si cede il passo.
      const grave = `${file}.${token}.vecchio`;
      try {
        await rename(file, grave);
      } catch {
        continue;
      }
      const moved = await readFile(grave, "utf8").catch(() => "");
      if (moved === text) {
        await unlink(grave).catch(() => {});
        continue;
      }
      const stolen = parse(moved);
      await link(grave, file).catch(() => {});
      await unlink(grave).catch(() => {});
      if (stolen) return { ok: false, pid: stolen.pid };
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
  throw new Error(`non riesco a prendere il lock ${file}`);
}

