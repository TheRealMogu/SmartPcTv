import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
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

export interface QuarantineOps {
  copyFile: (src: string, dst: string, mode?: number) => Promise<void>;
  now: () => Date;
}
const realQuarantine: QuarantineOps = { copyFile, now: () => new Date() };

/**
 * Tiene da parte una copia di un file rovinato: `<file>.rovinato-AAAAMMGG-OOMMSS` (ora UTC), con un suffisso
 * se esiste già; una copia precedente non si sovrascrive mai (COPYFILE_EXCL). Se la copia non riesce lancia:
 * chi chiama NON deve sostituire l'originale.
 */
export async function quarantine(file: string, ops: QuarantineOps = realQuarantine): Promise<string> {
  const stamp = ops.now().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  for (let n = 0; n < 50; n++) {
    const dst = `${file}.rovinato-${stamp}${n ? `-${n + 1}` : ""}`;
    try {
      await ops.copyFile(file, dst, constants.COPYFILE_EXCL);
      await chmod(dst, 0o600).catch(() => {});
      return dst;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  throw new Error("troppe copie .rovinato");
}

export type JsonRead = { state: "ok"; value: unknown } | { state: "missing" } | { state: "corrupt"; kept: string | null };

/**
 * Legge un file JSON. Assente → `missing`. Illeggibile (troncato, non JSON): si tiene una copia datata
 * (`quarantine`) e si dice `corrupt`, così chi chiama riparte dai valori predefiniti senza fermare l'avvio.
 * Se la copia NON riesce (`kept: null`) chi chiama non deve riscrivere il file: l'originale resta com'è.
 * Altri errori (permessi, disco) restano errori: non si butta via un file che esiste solo perché non si legge.
 */
export async function readJsonFile(file: string, label: string, ops: QuarantineOps = realQuarantine): Promise<JsonRead> {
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
    return { state: "corrupt", kept: await keepCopy(file, label, ops) };
  }
}

/** Copia di un file rovinato, con segnalazione nei log. null = copia non riuscita (l'originale va lasciato stare). */
export async function keepCopy(file: string, label: string, ops: QuarantineOps = realQuarantine): Promise<string | null> {
  try {
    const dst = await quarantine(file, ops);
    console.error(`[${label}] file rovinato: si riparte dai valori predefiniti (copia in ${dst})`);
    return dst;
  } catch (e) {
    console.error(`[${label}] file rovinato e COPIA NON RIUSCITA (${(e as Error).message}): l'originale non viene toccato, i valori predefiniti restano solo in memoria`);
    return null;
  }
}
