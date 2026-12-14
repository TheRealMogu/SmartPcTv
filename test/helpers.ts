import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Le copie `<file>.rovinato-DATA` di un file, in ordine di nome. */
export async function copies(file: string): Promise<string[]> {
  const pre = `${basename(file)}.rovinato-`;
  return (await readdir(dirname(file))).filter((n) => n.startsWith(pre)).sort().map((n) => join(dirname(file), n));
}
export async function onlyCopy(file: string): Promise<string> {
  const c = await copies(file);
  if (c.length !== 1) throw new Error(`attesa una copia di ${file}, trovate ${c.length}`);
  return readFile(c[0]!, "utf8");
}
