// Windows 11. Un solo PowerShell sempre attivo per volume, mouse e sospensione, comandi di sistema per l'alimentazione. Non provato su un Windows vero.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { LineBridge } from "./line-bridge.js";
import { ScriptPointer } from "./script-pointer.js";
import { backgroundValue, firstExisting, mainChromeProcesses, parsePidLines, stableNode } from "./common.js";
import type { Platform, PowerControl, Processes, Routes, Run, ServiceControl, Tools, VolumeControl, VolumeState } from "./types.js";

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

/** Un solo PowerShell sempre attivo per mouse, volume e sospensione (scripts/bridge-win32.ps1), creato al primo uso. */
let shared: LineBridge | null = null;
export const win32Bridge = (): LineBridge => (shared ??= new LineBridge("powershell.exe", [...PS, join(SCRIPTS, "bridge-win32.ps1")], undefined, "ponte-windows"));
export type Request = (line: string) => Promise<string>;
const bridgeRequest: Request = (line) => win32Bridge().request(line);

export function win32Volume(req: Request = bridgeRequest): VolumeControl {
  const get = async () => parseVolume(await req("v get"));
  return {
    get,
    async step(delta) {
      const cur = await get();
      const next = Math.min(100, Math.max(0, cur.percent + Math.round(delta)));
      if (delta > 0 && cur.muted) await req("v mute 0");
      return parseVolume(await req(`v set ${next}`));
    },
  };
}

export function win32Power(req: Request = bridgeRequest, run: Run = realRun): PowerControl {
  return {
    async can() {
      return "yes";
    },
    run(action) {
      // Sospensione con PowerState.Suspend dal ponte: non iberna anche se l'ibernazione è attiva (non provato).
      const p = action === "suspend" ? req("p suspend") : run("shutdown", ["/s", "/t", "0"]);
      p.catch((e: Error) => console.error(`[power] ${action}: ${e.message}`));
    },
  };
}

const CMD = ["-NoProfile", "-NonInteractive", "-Command"];

/** Processi con Get-CimInstance (Windows non ha /proc né SingletonLock leggibile). Testo dei comandi fisso, pid numerico. */
export function win32Processes(run: Run = realRun): Processes {
  return {
    profileLockHasPid: false,
    async commandLine(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return null;
      const out = await run("powershell.exe", [...CMD, `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]).then((r) => r.stdout.trim(), () => "");
      return out || null;
    },
    isZombie: async () => false,
    async chromeProcesses() {
      const script = "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }";
      const out = await run("powershell.exe", [...CMD, script], { timeout: 10_000 }).then((r) => r.stdout, () => "");
      return mainChromeProcesses(parsePidLines(out));
    },
  };
}

/** Nomi descrittivi delle schede virtuali di Windows (Hyper-V e WSL, VMware, VirtualBox, VPN, Bluetooth, tunnel). */
export const WIN_VIRTUAL = /(vethernet|\bwsl\b|hyper-v|vmware|virtualbox|\bvbox|docker|tailscale|zerotier|wireguard|openvpn|tap-windows|wintun|npcap|loopback|bluetooth|teredo|isatap|6to4)/i;

export function win32Routes(run: Run = realRun): Routes {
  const script = "(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).InterfaceAlias";
  const v = backgroundValue(async () => (await run("powershell.exe", [...CMD, script])).stdout.trim() || null, 30_000);
  return { defaultInterface: () => v.get(), isVirtual: (n) => WIN_VIRTUAL.test(n) };
}

/** Node stabile (cartella di installazione) e npm accanto; git di Git for Windows. */
export function win32Tools(env: Record<string, string | undefined> = process.env, current = process.execPath, exists: (p: string) => boolean = existsSync): Tools {
  const pf = env.ProgramFiles ?? "C:\\Program Files";
  const { node, warnings } = stableNode(current, [join(pf, "nodejs", "node.exe")], exists);
  const bin = dirname(node);
  const sys = env.SystemRoot ?? "C:\\Windows";
  return {
    git: firstExisting([join(pf, "Git", "cmd", "git.exe"), join(env.LOCALAPPDATA ?? "", "Programs", "Git", "cmd", "git.exe"), "git.exe"], exists),
    node,
    npm: join(bin, "node_modules", "npm", "bin", "npm-cli.js"),
    path: [bin, join(sys, "System32"), sys, join(pf, "Git", "cmd")].join(";"),
    keepEnv: ["SystemRoot", "windir", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ComSpec", "PATHEXT", "HOMEDRIVE", "HOMEPATH", "USERNAME"],
    warnings,
  };
}

/** Nome dell'attività nell'Utilità di pianificazione (scritta da install.ps1). */
export const TASK_NAME = "Salotto";
/** Codice d'uscita che chiede al supervisore (scripts/salotto-win.ps1) di ripartire subito. */
export const RESTART_EXIT = 75;

/**
 * Utilità di pianificazione: l'attività lancia un piccolo supervisore PowerShell che fa ripartire Salotto se esce
 * con errore o con RESTART_EXIT, e lo lascia chiuso se esce con 0 ("Esci"). Il supervisore mette SALOTTO_SERVICE.
 */
export function win32Service(env: NodeJS.ProcessEnv = process.env): ServiceControl {
  return {
    current: () => (env.SALOTTO_SERVICE === TASK_NAME ? TASK_NAME : null),
    checkCommand: (name) => ({ bin: "schtasks.exe", args: ["/Query", "/TN", name] }),
    restart: () => ({ exitCode: RESTART_EXIT }),
  };
}

export const win32: Platform = {
  id: "win32",
  dataDir: () => join(process.env.APPDATA ?? join(process.env.USERPROFILE ?? ".", "AppData", "Roaming"), "Salotto"),
  chromeBin: () => chromePath(),
  chromeArgs: [],
  createPointer: () => new ScriptPointer(win32Bridge()),
  volume: win32Volume(),
  audio: null,
  power: win32Power(),
  processes: win32Processes(),
  routes: win32Routes(),
  tools: () => win32Tools(),
  service: win32Service(),
};
