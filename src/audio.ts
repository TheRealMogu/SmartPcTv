// Uscite audio (PipeWire, wpctl): elenco e scelta di quella predefinita.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Sink {
  id: number;
  name: string;
  default: boolean;
}

/** Legge l'elenco "Sinks:" dall'output di `wpctl status`. */
export function parseSinks(status: string): Sink[] {
  const out: Sink[] = [];
  let inSinks = false;
  for (const raw of status.split("\n")) {
    const line = raw.replace(/[│├└─]/g, " ");
    if (/\bSinks:\s*$/.test(line)) {
      inSinks = true;
      continue;
    }
    if (inSinks && /^\s*[A-Za-z][^.]*:\s*$/.test(line)) inSinks = false;
    if (!inSinks) continue;
    const m = /^\s*(\*)?\s*(\d+)\.\s+(.+?)(?:\s+\[vol:[^\]]*\])?\s*$/.exec(line);
    if (m) out.push({ id: Number(m[2]), name: m[3]!.trim(), default: m[1] === "*" });
  }
  return out;
}

export async function listSinks(): Promise<Sink[]> {
  const { stdout } = await run("wpctl", ["status"], { timeout: 3000 });
  return parseSinks(stdout);
}

/** Rende `id` l'uscita predefinita, solo se è davvero una delle uscite elencate. */
export async function setDefaultSink(id: number): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  const sinks = await listSinks();
  if (!sinks.some((s) => s.id === id)) return false;
  await run("wpctl", ["set-default", String(id)], { timeout: 3000 });
  return true;
}
