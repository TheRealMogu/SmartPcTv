import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Pointer } from "../input.js";
import type { AudioOutputs, Platform, PowerAction, Processes, Routes, Run, ServiceControl, Sink, Tools, VolumeControl, VolumeState } from "./types.js";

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

/** Processi letti da /proc, come prima del livello piattaforme. */
export const linuxProcesses: Processes = {
  profileLockHasPid: true,
  commandLine: (pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => null),
  async isZombie(pid) {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => null);
    return stat !== null && /^\d+ \(.*\) Z/s.test(stat);
  },
  // Su Linux il profilo ha sempre il SingletonLock con il pid: non serve cercare tra i processi.
  chromeProcesses: async () => [],
};

/** Interfaccia della rotta predefinita, da /proc/net/route. */
export function linuxDefaultInterface(table?: string): string | null {
  try {
    for (const line of (table ?? readFileSync("/proc/net/route", "utf8")).split("\n").slice(1)) {
      const f = line.split("\t");
      if (f[1] === "00000000" && f[0]) return f[0];
    }
  } catch {
    /* non leggibile */
  }
  return null;
}

/** Interfacce virtuali (Docker, VPN, macchine virtuali): mai usate per il telefono. */
export const LINUX_VIRTUAL = /^(lo|docker|br-|veth|virbr|tun|tap|wg|tailscale|zt|vmnet|vboxnet)/;

export const linuxRoutes: Routes = { defaultInterface: () => linuxDefaultInterface(), isVirtual: (n) => LINUX_VIRTUAL.test(n) };

/** Node e npm di sistema, mai quelli di fnm: percorsi fissi come prima. */
export const linuxTools = (): Tools => ({ git: "/usr/bin/git", node: "/usr/bin/node", npm: "/usr/bin/npm", path: "/usr/bin:/usr/local/bin:/bin", keepEnv: [], warnings: [] });

/** Il servizio utente in cui gira questo processo (`salotto.service`), o null se è stato avviato in altro modo. */
export function serviceUnit(cgroup?: string): string | null {
  try {
    const text = cgroup ?? readFileSync("/proc/self/cgroup", "utf8");
    return /\/(salotto[a-z0-9-]*\.service)\s*$/m.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}

export const SYSTEMCTL = "/usr/bin/systemctl";

export const linuxService: ServiceControl = {
  current: () => serviceUnit(),
  checkCommand: (unit) => ({ bin: SYSTEMCTL, args: ["--user", "show", "--property=LoadState", unit] }),
  // --no-block: il riavvio chiude anche questo processo, l'ordine deve essere già in coda.
  restart: (unit) => ({ bin: SYSTEMCTL, args: ["--user", "restart", "--no-block", unit] }),
};

export const linux: Platform = {
  id: "linux",
  dataDir: () => join(homedir(), ".config", "salotto"),
  chromeBin: () => "google-chrome-stable",
  // Cookie e password cifrati con una chiave fissa, non con quella del portachiavi GNOME: i login restano validi
  // anche se il portachiavi è bloccato (login automatico, avvio da systemd) o cambia stato tra due avvii.
  chromeArgs: ["--password-store=basic", "--ozone-platform-hint=auto"],
  createPointer: () => new Pointer(),
  volume: linuxVolume(),
  audio: linuxAudio(),
  power: linuxPower(),
  processes: linuxProcesses,
  routes: linuxRoutes,
  tools: linuxTools,
  service: linuxService,
};
