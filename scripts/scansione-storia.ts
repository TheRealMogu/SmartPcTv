// Scansione della STORIA git (tutti i rami, tutte le righe aggiunte): stessi controlli della prova sui file
// (scripts/scanner.ts: MAC, IP locali IPv4/IPv6, token, domini non ammessi). Non fa parte di `npm test` sul repository
// vero: va lanciata a mano con `bash scripts/scansione-storia.sh`.
// Esce con 0 solo se la scansione è COMPLETA e senza riscontri; 1 = riscontri; 2 = scansione non possibile
// (clone shallow, errore di git): un errore non è mai un "tutto a posto".
import { spawnSync } from "node:child_process";
import { KNOWN, SELF, foreignDomains, scan, type KnownCommit } from "./scanner.js";

export { KNOWN, type KnownCommit };

export interface HistoryResult {
  status: "ok" | "hits" | "error";
  message: string;
  hits: string[];
  commits: number;
  /** Riscontri esclusi perché elencati in KNOWN (commit, file e valore esatti). */
  known: string[];
}

function isKnown(commit: string, hit: string, known: KnownCommit[]): boolean {
  return known.some((k) => k.commit.startsWith(commit) && commit.length >= 7 && k.values.some((v) => hit === `${k.file}: IP ${v}` || hit === `${k.file}: IPv6 ${v}` || hit === `${k.file}: MAC ${v}`));
}

function git(cwd: string, args: string[]): { out: string; code: number | null; err: string } {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 30 });
  return { out: r.stdout ?? "", code: r.status, err: (r.stderr ?? "") + (r.error ? String(r.error) : "") };
}

export function scanHistory(cwd: string = process.cwd(), known: KnownCommit[] = KNOWN): HistoryResult {
  const shallow = git(cwd, ["rev-parse", "--is-shallow-repository"]);
  if (shallow.code !== 0) return { status: "error", message: `git non risponde: ${shallow.err.trim()}`, hits: [], commits: 0, known: [] };
  if (shallow.out.trim() !== "false") return { status: "error", message: "il clone è SHALLOW (storia incompleta): `git fetch --unshallow` e riprova. Nessuna garanzia data.", hits: [], commits: 0, known: [] };
  const count = git(cwd, ["rev-list", "--all", "--count"]);
  const log = git(cwd, ["log", "--all", "-p", "-U0", "--no-color", "--format=commit:%h"]);
  if (log.code !== 0 || count.code !== 0) return { status: "error", message: `git log non riuscito: ${log.err.trim()}`, hits: [], commits: 0, known: [] };
  const hits = new Set<string>();
  const skipped = new Set<string>();
  let commit = "?";
  let file = "";
  // Intestazione di un file: da "diff --git" al primo "@@". Solo lì "+++ " è il nome del file; dentro le modifiche
  // una riga aggiunta che comincia con "++" diventa "+++ …" ed è una riga come le altre, da scansionare.
  let header = false;
  for (const line of log.out.split("\n")) {
    if (line.startsWith("commit:")) {
      // Nessuna riga d'intestazione o di modifica comincia così: è sempre l'inizio di un commit.
      commit = line.slice(7);
      file = "";
      header = false;
    } else if (line.startsWith("diff --git ")) {
      header = true;
      file = "";
    } else if (header) {
      if (line.startsWith("@@")) header = false;
      else if (line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice(6) : "";
    } else if (line.startsWith("+") && file && !SELF.includes(file) && file !== "package-lock.json" && !/\.(png|jpg|ico|woff2?)$/.test(file)) {
      for (const h of [...scan(file, line), ...foreignDomains(file, line)]) (isKnown(commit, h, known) ? skipped : hits).add(`${commit} ${h}`);
    }
  }
  const n = Number(count.out.trim());
  const note = skipped.size ? ` (${skipped.size} noti e innocui, elencati in KNOWN, scripts/scanner.ts)` : "";
  if (hits.size === 0) return { status: "ok", message: `nessun riscontro in ${n} commit${note}`, hits: [], commits: n, known: [...skipped] };
  return { status: "hits", message: `${hits.size} riscontri in ${n} commit${note}`, hits: [...hits], commits: n, known: [...skipped] };
}

if (process.argv[1]?.endsWith("scansione-storia.ts")) {
  const r = scanHistory();
  for (const h of r.hits) console.log(h);
  console.log(`${r.status === "ok" ? "OK" : r.status === "hits" ? "DA CONTROLLARE" : "ERRORE"}: ${r.message}`);
  process.exit(r.status === "ok" ? 0 : r.status === "hits" ? 1 : 2);
}
