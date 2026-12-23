// Pezzi in comune tra le piattaforme: nessun comando lanciato qui, solo calcoli (provati con valori simulati).
import { tmpdir } from "node:os";

/**
 * Un Node in una cartella che cambia o sparisce (fnm, nvm, volta, cartelle temporanee) non va scritto nei servizi
 * né usato dall'aggiornamento: al prossimo cambio di versione il percorso non esiste più.
 */
export function isUnstableNode(path: string, tmp: string = tmpdir()): boolean {
  const p = path.replace(/\\/g, "/").toLowerCase();
  const t = tmp.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
  if (t && (p === t || p.startsWith(`${t}/`))) return true;
  return /\/(fnm|fnm_multishells|\.fnm|nvm|\.nvm|volta|\.volta|asdf|\.asdf|n\/versions)\//.test(p) || /\/(tmp|temp)\//.test(p) || p.startsWith("/var/folders/");
}

/**
 * Node da usare per servizi e aggiornamenti: quello in uso se il percorso è stabile, altrimenti il primo di sistema
 * che esiste. Se nessuno esiste resta quello in uso, con un avviso.
 */
export function stableNode(current: string, systemCandidates: string[], exists: (p: string) => boolean, tmp?: string): { node: string; warnings: string[] } {
  if (!isUnstableNode(current, tmp)) return { node: current, warnings: [] };
  const sys = systemCandidates.find((c) => exists(c) && !isUnstableNode(c, tmp));
  if (sys) return { node: sys, warnings: [`Node in uso (${current}) è in una cartella che può sparire: uso quello di sistema (${sys})`] };
  return { node: current, warnings: [`Node in uso (${current}) è in una cartella che può sparire e non trovo un Node di sistema: installalo (vedi docs/INSTALLAZIONE.md)`] };
}

/** Il primo percorso che esiste, oppure l'ultimo dell'elenco (sarà l'errore a dire che manca). */
export function firstExisting(paths: string[], exists: (p: string) => boolean): string {
  return paths.find(exists) ?? paths[paths.length - 1]!;
}

/** Riga di comando con le virgolette tolte (Windows le mette intorno agli argomenti con spazi). */
export function unquote(cmd: string): string {
  return cmd.replace(/"/g, "");
}

/**
 * Il processo usa esattamente il profilo `profile` (percorso vero)? Si confronta il testo dopo `--user-data-dir=`
 * fino allo spazio prima del prossimo `--` o alla fine. Senza distinzione di maiuscole solo se `caseless` (Windows).
 */
export function usesProfile(cmd: string, profile: string, caseless: boolean): boolean {
  const c = unquote(cmd);
  const norm = (x: string) => {
    const y = x.replace(/[\\/]+$/, "");
    return caseless ? y.toLowerCase() : y;
  };
  for (const m of c.matchAll(/(?:^|\s)--user-data-dir=/g)) {
    const rest = c.slice(m.index + m[0].length);
    const dir = rest.split(/\s--/, 1)[0]!.trim();
    if (norm(dir) === norm(profile)) return true;
  }
  return false;
}

/** Processi di Chrome principali: si scartano i figli (`--type=renderer`, `--type=gpu-process`, …). */
export function mainChromeProcesses(lines: Array<{ pid: number; commandLine: string }>): Array<{ pid: number; commandLine: string }> {
  return lines.filter((l) => Number.isInteger(l.pid) && l.pid > 1 && l.commandLine.includes("--user-data-dir") && !/\s"?--type=/.test(l.commandLine));
}

/** Righe "pid<spazi o tab>riga di comando" (da `ps -axo pid=,command=` o dallo script PowerShell). */
export function parsePidLines(out: string): Array<{ pid: number; commandLine: string }> {
  const res: Array<{ pid: number; commandLine: string }> = [];
  for (const raw of out.split(/\r?\n/)) {
    const m = /^\s*(\d+)[\t ]+(.*\S)\s*$/.exec(raw);
    if (m) res.push({ pid: Number(m[1]), commandLine: m[2]! });
  }
  return res;
}

/**
 * Valore aggiornato in sottofondo: `get()` è sincrono e restituisce l'ultimo letto (null finché non arriva il primo).
 * La prima chiamata avvia la lettura; poi si rilegge ogni `everyMs`, con un timer che non tiene vivo il processo.
 */
export function backgroundValue<T>(read: () => Promise<T | null>, everyMs: number): { get(): T | null; refresh(): Promise<void> } {
  let value: T | null = null;
  let started = false;
  const refresh = async () => {
    value = await read().catch(() => value);
  };
  return {
    get() {
      if (!started) {
        started = true;
        void refresh();
        setInterval(() => void refresh(), everyMs).unref();
      }
      return value;
    },
    refresh,
  };
}
