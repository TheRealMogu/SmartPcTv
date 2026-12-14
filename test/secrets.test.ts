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
  "docs/SICUREZZA.md": ["fc00::", "fe80::"],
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

// --- domini. Solo questi possono comparire in un indirizzo http(s) nei file tracciati.
/** Le nove tile iniziali (src/sites.ts): servizi pubblici comuni. */
const TILE_DOMAINS = ["www.disneyplus.com", "www.netflix.com", "www.primevideo.com", "www.youtube.com", "www.raiplay.it", "www.mediasetinfinity.it", "www.paramountplus.com", "www.crunchyroll.com", "www.twitch.tv"];
/** Infrastruttura pubblica citata da codice, pagine e documenti (registri, font, spazi dei nomi, badge, ricerca). */
const INFRA_DOMAINS = ["registry.npmjs.org", "github.com", "fonts.googleapis.com", "fonts.gstatic.com", "opencollective.com", "www.w3.org", "img.shields.io", "data.iana.org", "html.duckduckgo.com", "localhost", "127.0.0.1"];
/** Nomi inventati dalle prove (nessuno è un dominio dell'utente). Aggiungerne uno è una scelta esplicita. */
const FAKE_DOMAINS = ["miosito.tv", "miosito.xyz", "miosito.cc", "miosito.net", "miosito.to", "miosito.pw", "miosito.com", "www.miosito.co.uk", "tv.miosito.net", "a.it", "s.it", "x.it", "d.com", "d.net", "clone.biz", "clone.com", "altro.com", "altronome.org", "sito.it", "nuovo.it", "vecchio.tv", "sito-di-prova.it", "www.apple.com", "example.com", "example.it", "esempio.it", "169.254.169.254", "10.0.0.1"];
/** Domini riservati agli esempi (RFC 2606): `.example` e le forme `*.example.it`, `*.esempio`. */
const isPlaceholder = (h: string) => /(^|\.)example(\.[a-z]{2,3})?$/.test(h) || /(^|\.)esempio$/.test(h);
const KNOWN_DOMAINS = new Set([...TILE_DOMAINS, ...INFRA_DOMAINS, ...FAKE_DOMAINS]);

/** Host (solo nomi con un punto e un'estensione) degli indirizzi http(s) in un testo che non sono ammessi. */
export function foreignDomains(file: string, t: string): string[] {
  const out: string[] = [];
  for (const m of t.matchAll(/https?:\/\/(?:[^\s/@"'`<>]*@)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) {
    const h = m[1]!.toLowerCase();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) && !KNOWN_DOMAINS.has(h)) { out.push(`${file}: IP ${h}`); continue; }
    if (!KNOWN_DOMAINS.has(h) && !isPlaceholder(h)) out.push(`${file}: dominio ${h}`);
  }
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

test("repository: gli indirizzi http(s) usano solo i nove domini delle tile, infrastruttura nota o nomi d'esempio", () => {
  const problems: string[] = [];
  for (const f of text) {
    if (f === "test/secrets.test.ts") continue;
    problems.push(...foreignDomains(f, readFileSync(root + f, "utf8")));
  }
  assert.deepEqual(problems, []);
});

test("secrets: le nove tile iniziali coincidono con l'elenco ammesso", () => {
  const src = readFileSync(root + "src/sites.ts", "utf8");
  const seed = [...src.matchAll(/url: "https:\/\/([^"]+)"/g)].map((m) => m[1]!).sort();
  assert.deepEqual(seed, [...TILE_DOMAINS].sort());
  assert.equal(TILE_DOMAINS.length, 9);
});

test("secrets: un dominio qualunque o un IP di rete non ammesso viene segnalato", () => {
  assert.deepEqual(foreignDomains("x", "vai su https://www.netflix.com/it e http://127.0.0.1:3000/tv e https://qualcosa.example.it/x"), []);
  assert.equal(foreignDomains("x", "https://casa-di-luca.duckdns.org/").length, 1);
  assert.equal(foreignDomains("x", "http://pippo.local:8080").length, 1);
  assert.equal(foreignDomains("x", "http://192.168.1.20/").length, 1);
  assert.equal(foreignDomains("x", "https://utente:pw@banca.it/").length, 1);
});

test("secrets: gli IPv6 locali si riconoscono, quelli pubblici e le ore no", () => {
  for (const a of ["fd12:3456:789a::1", "fc00::5", "fe80::1", "febf::2"]) assert.equal(scan("x", `host ${a} fine`).length, 1, a);
  for (const a of ["2606:4700::1", "2001:db8::1", "12:30:45", "fec0::1", "::1", "::"]) assert.deepEqual(scan("x", `ora ${a} fine`), [], a);
  assert.equal(scan("x", "192.168.1.5").length, 1);
});
