// Windows 11. PowerShell per volume e mouse, comandi di sistema per l'alimentazione. Non provato su un Windows vero.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ScriptPointer } from "./script-pointer.js";
import type { Platform, PowerControl, Run, VolumeControl, VolumeState } from "./types.js";

const exec = promisify(execFile);
const realRun: Run = (file, args, opts) => exec(file, args, { timeout: opts?.timeout ?? 8000, windowsHide: true });
const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts");
const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"];

/** "45 0" = 45%, non muto. */
export function parseVolume(out: string): VolumeState {
  const m = /(\d+)\s+([01])\s*$/.exec(out.trim());
  if (!m) throw new Error(`risposta inattesa da PowerShell: ${out.trim()}`);
  return { percent: Number(m[1]), muted: m[2] === "1" };
}

export function chromePath(env: Record<string, string | undefined> = process.env, exists: (p: string) => boolean = existsSync): string {
  const tail = join("Google", "Chrome", "Application", "chrome.exe");
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((x): x is string => !!x);
  return roots.map((r) => join(r, tail)).find(exists) ?? "chrome.exe";
}

export function win32Volume(run: Run = realRun): VolumeControl {
  const ps = (...a: string[]) => run("powershell.exe", [...PS, join(SCRIPTS, "volume-win32.ps1"), ...a]);
  const get = async () => parseVolume((await ps("get")).stdout);
  return {
    get,
    async step(delta) {
      const cur = await get();
      const next = Math.min(100, Math.max(0, cur.percent + Math.round(delta)));
      if (delta > 0 && cur.muted) await ps("mute", "0");
      await ps("set", String(next));
      return get();
    },
  };
}

export function win32Power(run: Run = realRun): PowerControl {
  return {
    async can() {
      return "yes";
    },
    run(action) {
      // Con l'ibernazione attiva questo comando iberna invece di sospendere: dipende dalle impostazioni di Windows.
      const p = action === "suspend" ? run("rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"]) : run("shutdown", ["/s", "/t", "0"]);
      p.catch((e: Error) => console.error(`[power] ${action}: ${e.message}`));
    },
  };
}

export const win32: Platform = {
  id: "win32",
  dataDir: () => join(process.env.APPDATA ?? join(process.env.USERPROFILE ?? ".", "AppData", "Roaming"), "Salotto"),
  chromeBin: () => chromePath(),
  createPointer: () => new ScriptPointer("powershell.exe", [...PS, join(SCRIPTS, "pointer-win32.ps1")]),
  volume: win32Volume(),
  audio: null,
  power: win32Power(),
};
