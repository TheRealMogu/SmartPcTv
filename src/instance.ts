import { tmpdir } from "node:os";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const LOCK_FILE = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "salotto.lock");

/** Il processo esiste ed è davvero Salotto (non un pid riusato da altro). */
async function isSalotto(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const cmd = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return /main\.ts|salotto/i.test(cmd);
  } catch {
    return true; // niente /proc (non Linux): ci si fida del pid
  }
}

export type LockResult = { ok: true; release: () => Promise<void> } | { ok: false; pid: number };

/**
 * Istanza unica. Scrive il pid in un file; se il file c'è e il pid è vivo, un'altra
 * istanza sta girando. Se il pid non esiste più, il lock è vecchio e si ignora.
 */
export async function acquireLock(file: string = LOCK_FILE, pid: number = process.pid): Promise<LockResult> {
  await mkdir(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeFile(file, String(pid), { flag: "wx" });
      return { ok: true, release: () => unlink(file).catch(() => {}) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const other = Number.parseInt((await readFile(file, "utf8").catch(() => "")).trim(), 10);
    if (Number.isInteger(other) && other !== pid && (await isSalotto(other))) return { ok: false, pid: other };
    await unlink(file).catch(() => {}); // vecchio: si toglie e si riprova
  }
  throw new Error(`non riesco a prendere il lock ${file}`);
}
