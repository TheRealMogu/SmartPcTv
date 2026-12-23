// macOS. Comandi di sistema (osascript, pmset) e ponte JXA per il mouse. Non provato su un Mac vero.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ScriptPointer } from "./script-pointer.js";
import { backgroundValue, firstExisting, mainChromeProcesses, parsePidLines, stableNode } from "./common.js";
import type { Platform, PowerControl, Processes, Routes, Run, ServiceControl, Tools, VolumeControl, VolumeState } from "./types.js";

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

/** Processi con `ps` (macOS non ha /proc). */
export function darwinProcesses(run: Run = realRun): Processes {
  return {
    profileLockHasPid: true,
    async commandLine(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return null;
      const out = await run("/bin/ps", ["-p", String(pid), "-o", "command="]).then((r) => r.stdout.trim(), () => "");
      return out || null;
    },
    async isZombie(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return false;
      const out = await run("/bin/ps", ["-p", String(pid), "-o", "stat="]).then((r) => r.stdout.trim(), () => "");
      return out.startsWith("Z");
    },
    async chromeProcesses() {
      const out = await run("/bin/ps", ["-axww", "-o", "pid=,command="], { timeout: 5000 }).then((r) => r.stdout, () => "");
      return mainChromeProcesses(parsePidLines(out));
    },
  };
}

/** "   interface: en0" dall'uscita di `route -n get default`. */
export function parseRouteGet(out: string): string | null {
  return /^\s*interface:\s*(\S+)\s*$/m.exec(out)?.[1] ?? null;
}

/**
 * Interfacce da non usare per il QR: loopback, tunnel e VPN (utun, ipsec, ppp), AirDrop (awdl, llw), ponti e
 * condivisione Internet (bridge, ap), Thunderbolt e IPv6 su IPv4 (gif, stf), anpi, e quelle di macchine virtuali.
 */
export const DARWIN_VIRTUAL = /^(lo\d|utun|awdl|llw|bridge|ap\d|anpi|gif|stf|ipsec|ppp|vmnet|vboxnet|feth|tailscale|zt)/;

export function darwinRoutes(run: Run = realRun): Routes {
  const v = backgroundValue(async () => parseRouteGet((await run("/sbin/route", ["-n", "get", "default"])).stdout), 30_000);
  return { defaultInterface: () => v.get(), isVirtual: (n) => DARWIN_VIRTUAL.test(n) };
}

/** Node stabile (Homebrew) e npm accanto; git di Homebrew o degli strumenti di Xcode. */
export function darwinTools(current = process.execPath, exists: (p: string) => boolean = existsSync): Tools {
  const { node, warnings } = stableNode(current, ["/opt/homebrew/bin/node", "/usr/local/bin/node"], exists);
  const bin = dirname(node);
  return {
    git: firstExisting(["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"], exists),
    node,
    npm: join(bin, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
    path: [bin, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].join(":"),
    keepEnv: ["TMPDIR"],
    warnings,
  };
}

/** Etichetta del LaunchAgent scritto da install.sh. */
export const LAUNCH_LABEL = "it.salotto.server";

/** launchd: il servizio si riconosce dalla variabile messa nel LaunchAgent (o da quella che launchd dà a ogni lavoro). */
export function darwinService(env: NodeJS.ProcessEnv = process.env, uid: () => number = () => userInfo().uid): ServiceControl {
  const domain = (label: string) => `gui/${uid()}/${label}`;
  return {
    current() {
      const s = env.SALOTTO_SERVICE ?? env.XPC_SERVICE_NAME;
      return s && /^it\.salotto(\.[a-z0-9-]+)*$/.test(s) ? s : null;
    },
    checkCommand: (label) => ({ bin: "/bin/launchctl", args: ["print", domain(label)] }),
    // kickstart -k ferma il lavoro (anche questo processo) e lo fa ripartire subito.
    restart: (label) => ({ bin: "/bin/launchctl", args: ["kickstart", "-k", domain(label)] }),
  };
}

export const darwin: Platform = {
  id: "darwin",
  dataDir: () => join(homedir(), "Library", "Application Support", "Salotto"),
  chromeBin: () => chromePath(),
  chromeArgs: [],
  createPointer: () => new ScriptPointer("osascript", ["-l", "JavaScript", POINTER]),
  volume: darwinVolume(),
  audio: null,
  power: darwinPower(),
  processes: darwinProcesses(),
  routes: darwinRoutes(),
  tools: () => darwinTools(),
  service: darwinService(),
};
