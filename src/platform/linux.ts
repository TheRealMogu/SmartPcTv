import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Pointer } from "../input.js";
import type { AudioOutputs, Platform, PowerAction, Run, Sink, VolumeControl, VolumeState } from "./types.js";

const exec = promisify(execFile);
const realRun: Run = (file, args, opts) => exec(file, args, { timeout: opts?.timeout ?? 3000 });
const SINK = "@DEFAULT_AUDIO_SINK@";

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

export function linuxVolume(run: Run = realRun): VolumeControl {
  const get = async (): Promise<VolumeState> => {
    const { stdout } = await run("wpctl", ["get-volume", SINK]);
    const m = /Volume:\s*([0-9.]+)/.exec(stdout);
    if (!m) throw new Error(`risposta inattesa da wpctl: ${stdout.trim()}`);
    return { percent: Math.round(parseFloat(m[1]!) * 100), muted: stdout.includes("[MUTED]") };
  };
  return {
    get,
    async step(delta) {
      const n = Math.min(25, Math.max(1, Math.round(Math.abs(delta))));
      if (delta > 0) await run("wpctl", ["set-mute", SINK, "0"]);
      await run("wpctl", ["set-volume", "-l", "1.0", SINK, `${n}%${delta >= 0 ? "+" : "-"}`]);
      return get();
    },
  };
}

export function linuxAudio(run: Run = realRun): AudioOutputs {
  const list = async () => parseSinks((await run("wpctl", ["status"])).stdout);
  return {
    list,
    async setDefault(id) {
      if (!Number.isInteger(id) || !(await list()).some((s) => s.id === id)) return false;
      await run("wpctl", ["set-default", String(id)]);
      return true;
    },
  };
}

export function linuxPower(run: Run = realRun, systemctl: typeof execFile = execFile): { can: (a: PowerAction) => Promise<string>; run: (a: PowerAction) => void } {
  return {
    async can(action) {
      const method = action === "suspend" ? "CanSuspend" : "CanPowerOff";
      try {
        const { stdout } = await run("busctl", ["--system", "call", "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", method]);
        return /"([^"]*)"/.exec(stdout)?.[1] ?? "na";
      } catch {
        return "na";
      }
    },
    // systemctl come utente della sessione (polkit, niente sudo).
    run(action) {
      systemctl("systemctl", [action], (err) => {
        if (err) console.error(`[power] systemctl ${action}: ${err.message}`);
      });
    },
  };
}

export const linux: Platform = {
  id: "linux",
  dataDir: () => join(homedir(), ".config", "salotto"),
  chromeBin: () => "google-chrome-stable",
  createPointer: () => new Pointer(),
  volume: linuxVolume(),
  audio: linuxAudio(),
  power: linuxPower(),
};
