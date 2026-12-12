import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Cartella privata: 0700 (anche se esisteva già con permessi più larghi). */
export async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {});
}

/**
 * Scrittura atomica: file temporaneo nella stessa cartella, poi rename.
 * Il file nasce già con i permessi voluti (0600 per i dati privati).
 */
export async function atomicWrite(file: string, data: string | Buffer, mode = 0o600): Promise<void> {
  await ensurePrivateDir(dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, { mode });
  await chmod(tmp, mode).catch(() => {});
  await rename(tmp, file);
}
