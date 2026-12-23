import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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

/** Un Chrome/Chromium vero: SALOTTO_CHROME, google-chrome-stable, chromium, /opt/pw-browsers. null se non c'è. */
export function findChrome(): string | null {
  const cands: string[] = [];
  if (process.env.SALOTTO_CHROME) cands.push(process.env.SALOTTO_CHROME);
  for (const n of ["google-chrome-stable", "chromium"]) {
    try { cands.push(execFileSync("which", [n], { encoding: "utf8" }).trim()); } catch { /* non c'è */ }
  }
  try {
    for (const d of readdirSync("/opt/pw-browsers")) {
      try {
        for (const sub of readdirSync(join("/opt/pw-browsers", d))) if (/^chrome-linux/.test(sub)) cands.push(join("/opt/pw-browsers", d, sub, "chrome"));
      } catch { /* non è una cartella */ }
    }
  } catch { /* nessuna cartella */ }
  return cands.find((c) => c && existsSync(c)) ?? null;
}

/**
 * Chrome vero, headless, con cartella dati temporanea (mai il profilo di tutti i giorni) e un server locale su `port`
 * che fa da home (`null`: lo avvia la prova stessa, dopo). Con `screen` la finestra è vera, sullo schermo, con le opzioni di Salotto più `args`.
 * Da usare una volta sola per file di prova: la configurazione si legge all'importazione.
 */
export async function realChrome(bin: string, port: number, handler: RequestListener | null, screen?: { args: string[] }) {
  const dir = await mkdtemp(join(tmpdir(), "salotto-real-"));
  const wrapper = join(dir, "chrome.sh");
  const flags = screen ? screen.args.join(" ") : "--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --window-size=1280,720 --autoplay-policy=no-user-gesture-required";
  writeFileSync(wrapper, `#!/bin/sh\nexec "${bin}" ${flags} "$@"\n`);
  chmodSync(wrapper, 0o755);
  process.env.SALOTTO_DIR = join(dir, "dati");
  process.env.SALOTTO_CHROME = wrapper;
  process.env.SALOTTO_PORT = String(port);
  const http: Server = createServer(handler ?? undefined);
  if (handler) await new Promise<void>((r) => http.listen(port, "127.0.0.1", () => r()));
  const c = await import("../src/chrome.js");
  const stop = async () => {
    await c.quitChrome();
    http.closeAllConnections();
    http.close();
    for (let i = 0; i < 40 && (await c.profileUser(join(dir, "dati", "chrome-profile"))); i++) await new Promise((r) => setTimeout(r, 100));
    try { execFileSync("pkill", ["-f", join(dir, "dati")]); } catch { /* già chiuso */ }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  };
  if (!(await c.ensureChrome())) {
    const why = c.lastChromeError;
    await stop();
    throw new Error(why ?? "Chrome non partito");
  }
  const ev = async <T = any>(expression: string, opts: Record<string, unknown> = {}): Promise<T> => {
    const r = (await c.cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, ...opts })) as { result?: { value?: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "errore nella pagina");
    return r.result?.value as T;
  };
  /** Apre un indirizzo locale e aspetta che sia caricato. `localhost` è un'origine diversa dalla home TV (127.0.0.1): vale come un sito. */
  const open = async (path: string, host = "localhost") => {
    const url = `http://${host}:${port}${path}`;
    await c.navigate(url);
    for (let i = 0; i < 100; i++) {
      if (await ev(`location.href === ${JSON.stringify(url)} && document.readyState === "complete"`).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`${path} non si carica`);
  };
  return { http, cdp: c.cdp, ev, open, stop };
}

/**
 * Permessi POSIX di un file o di una cartella. Windows non li ha (la cartella dati sta nel profilo utente, protetta
 * dalle ACL): lì il controllo si salta, il resto della prova no.
 */
export async function assertMode(path: string, mode: number, message?: string): Promise<void> {
  if (process.platform === "win32") return;
  const { stat } = await import("node:fs/promises");
  const got = (await stat(path)).mode & 0o777;
  if (got !== mode) throw new Error(`${message ?? path}: permessi ${got.toString(8)}, attesi ${mode.toString(8)}`);
}

/** Opzione `skip` per le prove che hanno senso solo su alcuni sistemi: false se si gira, altrimenti il motivo. */
export function onlyOn(systems: NodeJS.Platform[], why: string): false | string {
  return systems.includes(process.platform) ? false : `solo ${systems.join("/")}: ${why}`;
}
