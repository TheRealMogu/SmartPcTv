// macOS. Comandi di sistema (osascript, pmset) e ponte JXA per il mouse. Non provato su un Mac vero.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ScriptPointer } from "./script-pointer.js";
import type { Platform, PowerControl, Run, VolumeControl, VolumeState } from "./types.js";

const exec = promisify(execFile);
const realRun: Run = (file, args, opts) => exec(file, args, { timeout: opts?.timeout ?? 3000 });
const POINTER = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "pointer-darwin.js");

/** "output volume:50, input volume:75, alert volume:100, output muted:false" */
export function parseVolumeSettings(out: string): VolumeState {
  const v = /output volume:\s*(\d+)/.exec(out);
  if (!v) throw new Error(`risposta inattesa da osascript: ${out.trim()}`);
  return { percent: Number(v[1]), muted: /output muted:\s*true/.test(out) };
}

export function chromePath(exists: (p: string) => boolean = existsSync, home = homedir()): string {
  const app = "Google Chrome.app/Contents/MacOS/Google Chrome";
  const candidates = [`/Applications/${app}`, join(home, "Applications", app)];
  return candidates.find(exists) ?? candidates[0]!;
}

export function darwinVolume(run: Run = realRun): VolumeControl {
  const get = async () => parseVolumeSettings((await run("osascript", ["-e", "get volume settings"])).stdout);
  return {
    get,
    async step(delta) {
      const cur = await get();
      const next = Math.min(100, Math.max(0, cur.percent + Math.round(delta)));
      await run("osascript", ["-e", `set volume output volume ${next}`]);
      if (delta > 0 && cur.muted) await run("osascript", ["-e", "set volume without output muted"]);
      return get();
    },
  };
}

export function darwinPower(run: Run = realRun): PowerControl {
  return {
    async can() {
      return "yes";
    },
    run(action) {
      const p = action === "suspend" ? run("pmset", ["sleepnow"]) : run("osascript", ["-e", 'tell application "System Events" to shut down']);
      p.catch((e: Error) => console.error(`[power] ${action}: ${e.message}`));
    },
  };
}

export const darwin: Platform = {
  id: "darwin",
  dataDir: () => join(homedir(), "Library", "Application Support", "Salotto"),
  chromeBin: () => chromePath(),
  createPointer: () => new ScriptPointer("osascript", ["-l", "JavaScript", POINTER]),
  volume: darwinVolume(),
  audio: null,
  power: darwinPower(),
};
