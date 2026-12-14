import { randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Cartella privata: 0700 (anche se esisteva già con permessi più larghi). */
export async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {});
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Scrittura atomica: file temporaneo (nome unico) nella stessa cartella, poi rename.
 * Il file nasce già con i permessi voluti (0600 per i dati privati).
 * Le scritture sullo stesso file vanno una dopo l'altra, nell'ordine di chiamata: due richieste
 * insieme non si pestano i piedi e vince l'ultima.
 */
export function atomicWrite(file: string, data: string | Buffer, mode = 0o600): Promise<void> {
  const run = async () => {
    await ensurePrivateDir(dirname(file));
    const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(tmp, data, { mode });
      await chmod(tmp, mode).catch(() => {});
      await rename(tmp, file);
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
  };
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev.then(run, run);
  const tail = next.catch(() => {});
  queues.set(file, tail);
  void tail.then(() => queues.get(file) === tail && queues.delete(file));
  return next;
}

/**
 * Legge un file JSON. Assente → `missing`. Illeggibile (troncato, non JSON): si tiene una copia
 * `<file>.rovinato` e si dice `corrupt`, così chi chiama riparte dai valori predefiniti senza fermare l'avvio.
 * Altri errori (permessi, disco) restano errori: non si butta via un file che esiste solo perché non si legge.
 */
export async function readJsonFile(file: string, label: string): Promise<{ state: "ok"; value: unknown } | { state: "missing" } | { state: "corrupt" }> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: "missing" };
    throw e;
  }
  try {
    return { state: "ok", value: JSON.parse(text) };
  } catch {
    console.error(`[${label}] file rovinato: si riparte dai valori predefiniti (copia in ${file}.rovinato)`);
    await copyFile(file, `${file}.rovinato`).catch(() => {});
    return { state: "corrupt" };
  }
}
