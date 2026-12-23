// `npm run doctor` (o `salotto doctor`): controlla ciò che serve a Salotto e, per ogni cosa che manca,
// stampa la riga esatta per sistemarla. Non cambia nulla: solo letture.
import { existsSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { delimiter, isAbsolute, join } from "node:path";
import { isUnstableNode } from "./platform/common.js";
import { darwinChecks, linuxChecks, realCanWrite, win32Checks, type Check, type SystemDeps } from "./platform/doctor.js";
import type { Platform } from "./platform/types.js";

export type { Check };

export interface DoctorDeps extends SystemDeps {
  platform: Pick<Platform, "id" | "chromeBin" | "tools">;
  /** Cartella dati in uso (SALOTTO_DIR o quella del sistema). */
  dataDir: string;
  nodeVersion: string;
  /** Il Node che sta facendo girare il controllo (può essere quello di fnm o nvm). */
  execPath: string;
  port: number;
  env: Record<string, string | undefined>;
  exists: (p: string) => boolean;
  /** Stato HTTP di una richiesta locale, null se nessuno risponde. */
  status: (url: string) => Promise<number | null>;
  /** true se la porta si può aprire su 127.0.0.1 (cioè è libera). */
  portFree: (port: number) => Promise<boolean>;
  lanIp: () => string | null;
  dirMode: (p: string) => number | null;
}

const MIN_NODE = 22;

function inPath(bin: string, env: Record<string, string | undefined>, exists: (p: string) => boolean): boolean {
  if (isAbsolute(bin)) return exists(bin);
  return (env.PATH ?? "").split(delimiter).some((d) => d && exists(join(d, bin)));
}

export async function runDoctor(d: DoctorDeps): Promise<Check[]> {
  const id = d.platform.id;
  const checks: Check[] = [];
  const installHint = id === "win32" ? "powershell -ExecutionPolicy Bypass -File .\\install.ps1" : "./install.sh";

  const major = Number(d.nodeVersion.replace(/^v/, "").split(".")[0]);
  checks.push(major >= MIN_NODE ? { area: "Node", level: "ok", detail: `versione ${d.nodeVersion}` } : { area: "Node", level: "fail", detail: `versione ${d.nodeVersion}: serve la ${MIN_NODE} o più recente`, fix: [installHint + "   (installa Node 22 con il gestore del sistema)"] });
  const tools = d.platform.tools();
  if (isUnstableNode(d.execPath)) checks.push({ area: "Node", level: "warn", detail: `${d.execPath} è di un gestore di versioni o in una cartella temporanea: il servizio usa ${tools.node}`, fix: id === "linux" ? ["fnm use system   (senza cambiare il predefinito di fnm)"] : undefined });
  for (const w of tools.warnings) checks.push({ area: "Node", level: "warn", detail: w });

  const chrome = d.platform.chromeBin();
  checks.push(inPath(chrome, d.env, d.exists) ? { area: "Chrome", level: "ok", detail: chrome } : { area: "Chrome", level: "fail", detail: `Google Chrome non trovato (${chrome})`, fix: [installHint] });

  const dir = d.dataDir;
  const mode = d.dirMode(dir);
  if (mode === null) checks.push({ area: "Dati", level: "warn", detail: `${dir} non c'è ancora: si crea al primo avvio` });
  else if (id !== "win32" && (mode & 0o077) !== 0) checks.push({ area: "Dati", level: "fail", detail: `${dir} leggibile da altri utenti (${(mode & 0o777).toString(8)})`, fix: [`chmod 700 "${dir}"`] });
  else checks.push({ area: "Dati", level: "ok", detail: dir });

  // Linux con il socket di systemd: a Salotto fermo la porta è tenuta da systemd, e una richiesta lo
  // avvierebbe. Il doctor non avvia nulla: lo dice e basta.
  const quiet = id === "linux" ? await Promise.all([unitState(d, "salotto.service"), unitState(d, "salotto.socket")]) : null;
  const tv = quiet && quiet[0] !== "active" && quiet[1] === "active" ? "socket" : await d.status(`http://127.0.0.1:${d.port}/tv`);
  if (tv === "socket") checks.push({ area: "Porta", level: "ok", detail: `Salotto è fermo; la porta ${d.port} è tenuta da salotto.socket e parte alla prima connessione` });
  else if (tv === 200) checks.push({ area: "Porta", level: "ok", detail: `Salotto risponde su 127.0.0.1:${d.port}` });
  else if (await d.portFree(d.port)) checks.push({ area: "Porta", level: "warn", detail: `Salotto non è avviato (porta ${d.port} libera)`, fix: [id === "win32" ? "schtasks /Run /TN Salotto" : id === "darwin" ? `launchctl kickstart gui/${d.uid}/it.salotto.server` : "scripts/salotto-launch"] });
  else checks.push({ area: "Porta", level: "fail", detail: `porta ${d.port} occupata da un altro programma`, fix: [id === "win32" ? `Get-NetTCPConnection -LocalPort ${d.port} | Select-Object OwningProcess` : `lsof -nP -iTCP:${d.port} -sTCP:LISTEN`] });

  const ip = d.lanIp();
  checks.push(ip ? { area: "Rete", level: "ok", detail: `indirizzo per il telefono: ${ip}` } : { area: "Rete", level: "warn", detail: "nessuna rete locale trovata: il telefono non può collegarsi (solo 127.0.0.1)" });

  const system = id === "linux" ? linuxChecks : id === "darwin" ? darwinChecks : win32Checks;
  checks.push(...(await system(d)));
  return checks;
}

const unitState = (d: DoctorDeps, unit: string) => d.run("systemctl", ["--user", "is-active", unit], { timeout: 8000 }).then((r) => r.stdout.trim(), (e: { stdout?: string }) => String(e?.stdout ?? "").trim() || null);

const MARK = { ok: "OK ", warn: " ! ", fail: "NO " } as const;

export function report(checks: Check[]): { text: string; failed: number } {
  const lines: string[] = [];
  for (const c of checks) {
    lines.push(`${MARK[c.level]} ${c.area}: ${c.detail}`);
    for (const f of c.fix ?? []) lines.push(`      ${f}`);
  }
  const failed = checks.filter((c) => c.level === "fail").length;
  const warned = checks.filter((c) => c.level === "warn").length;
  lines.push("", failed ? `${failed} da sistemare, ${warned} avvisi.` : warned ? `Tutto il necessario c'è (${warned} avvisi).` : "Tutto a posto.");
  return { text: lines.join("\n"), failed };
}

export const realDeps = {
  canWrite: realCanWrite,
  exists: existsSync,
  async status(url: string) {
    return fetch(url, { signal: AbortSignal.timeout(3000), redirect: "manual" }).then((r) => r.status, () => null);
  },
  portFree(port: number) {
    return new Promise<boolean>((r) => {
      const s = createServer();
      s.once("error", () => r(false));
      s.listen(port, "127.0.0.1", () => s.close(() => r(true)));
    });
  },
  dirMode(p: string) {
    try {
      return statSync(p).mode;
    } catch {
      return null;
    }
  },
};
