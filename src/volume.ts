import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const SINK = "@DEFAULT_AUDIO_SINK@";

/** Volume attuale in percentuale (PipeWire, wpctl). */
export async function getVolume(): Promise<{ percent: number; muted: boolean }> {
  const { stdout } = await run("wpctl", ["get-volume", SINK], { timeout: 3000 });
  const m = /Volume:\s*([0-9.]+)/.exec(stdout);
  if (!m) throw new Error(`risposta inattesa da wpctl: ${stdout.trim()}`);
  return { percent: Math.round(parseFloat(m[1]!) * 100), muted: stdout.includes("[MUTED]") };
}

/** Cambia il volume a passi (default 5%), mai oltre il 100%. Toglie il muto se sale. */
export async function stepVolume(deltaPercent: number): Promise<{ percent: number; muted: boolean }> {
  const n = Math.min(25, Math.max(1, Math.round(Math.abs(deltaPercent))));
  const arg = `${n}%${deltaPercent >= 0 ? "+" : "-"}`;
  if (deltaPercent > 0) await run("wpctl", ["set-mute", SINK, "0"], { timeout: 3000 });
  await run("wpctl", ["set-volume", "-l", "1.0", SINK, arg], { timeout: 3000 });
  return getVolume();
}
