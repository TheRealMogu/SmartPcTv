// Nel repository non devono finire dati veri della rete di casa, token o file privati.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isIPv6 } from "node:net";

const root = new URL("..", import.meta.url).pathname;
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const text = tracked.filter((f) => !/\.(png|jpg|ico|woff2?)$/.test(f) && f !== "package-lock.json");

test("repository: nessun file privato tracciato (token, dispositivi, impostazioni, profilo, foto)", () => {
  const bad = tracked.filter((f) => /(^|\/)(local\.token|auth\.json|devices\.json|settings\.json|sites\.json|background\.jpg|\.env[^/]*|.*\.pem|.*\.key|.*\.rovinato(-.*)?)$|chrome-profile\//.test(f));
  assert.deepEqual(bad, []);
});

// Dati finti ammessi nelle prove: file → valori esatti. Tutto il resto, anche in test/, è un problema.
// Sono tutti vettori di prova per i controlli "indirizzo privato" (reti d'esempio, non quelle dell'utente) e i prefissi in network.ts.
const ALLOW: Record<string, string[]> = {
  "src/network.ts": ["fc00::", "fe80::"],
  "test/discovery.test.ts": ["10.0.0.5", "fd00::1", "fe80::1"],
  "test/security.test.ts": ["10.0.0.1", "10.0.0.5", "10.0.0.7", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1"],
};

const isLocalV6 = (a: string): boolean => {
  if (!isIPv6(a)) return false;
  const first = parseInt(a.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 /* fc00::/7 */ || (first & 0xffc0) === 0xfe80 /* fe80::/10 */;
};

/** Cerca dati di rete veri in un testo. Ritorna le righe-problema. */
export function scan(file: string, t: string): string[] {
  const macOk = /^(00:00:00:00:00:00|aa:bb:cc:dd:ee:ff|ff:ff:ff:ff:ff:ff)$/i;
  const allowed = new Set(ALLOW[file] ?? []);
  const out: string[] = [];
  for (const m of t.matchAll(/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi)) if (!macOk.test(m[0]) && !allowed.has(m[0])) out.push(`${file}: MAC ${m[0]}`);
  for (const m of t.matchAll(/\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g)) if (!allowed.has(m[0])) out.push(`${file}: IP ${m[0]}`);
  // IPv6 locali (ULA fc00::/7 e link-local fe80::/10; ::1 e :: non dicono nulla della rete di casa)
  for (const m of t.matchAll(/(?<![0-9a-z:.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-z:])/gi)) if (isLocalV6(m[0]) && !allowed.has(m[0])) out.push(`${file}: IPv6 ${m[0]}`);
  for (const m of t.matchAll(/(?:token|secret|password|bearer)["']?\s*[:=]\s*["'][A-Za-z0-9_-]{24,}["']/gi)) out.push(`${file}: ${m[0].slice(0, 20)}…`);
  return out;
}

test("repository: nessun MAC, IP di rete locale (IPv4 e IPv6) o token veri nei file, prove comprese", () => {
  const problems: string[] = [];
  for (const f of text) {
    if (f === "test/secrets.test.ts") continue; // contiene gli schemi di ricerca e gli esempi qui sotto
    problems.push(...scan(f, readFileSync(root + f, "utf8")));
  }
  assert.deepEqual(problems, []);
});

test("secrets: gli IPv6 locali si riconoscono, quelli pubblici e le ore no", () => {
  for (const a of ["fd12:3456:789a::1", "fc00::5", "fe80::1", "febf::2"]) assert.equal(scan("x", `host ${a} fine`).length, 1, a);
  for (const a of ["2606:4700::1", "2001:db8::1", "12:30:45", "fec0::1", "::1", "::"]) assert.deepEqual(scan("x", `ora ${a} fine`), [], a);
  assert.equal(scan("x", "192.168.1.5").length, 1);
});
