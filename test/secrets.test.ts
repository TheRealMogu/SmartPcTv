// Nel repository non devono finire dati veri della rete di casa, token o file privati.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ALLOW, SELF, TILE_DOMAINS, foreignDomains, scan } from "../scripts/scanner.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const text = tracked.filter((f) => !/\.(png|jpg|ico|woff2?)$/.test(f) && f !== "package-lock.json");

test("repository: nessun file privato tracciato (token, dispositivi, impostazioni, profilo, foto)", () => {
  const bad = tracked.filter((f) => /(^|\/)(local\.token|auth\.json|devices\.json|settings\.json|sites\.json|background\.jpg|\.env[^/]*|.*\.pem|.*\.key|.*\.rovinato(-.*)?)$|chrome-profile\//.test(f));
  assert.deepEqual(bad, []);
});

test("repository: nessun MAC, IP di rete locale (IPv4 e IPv6) o token veri nei file, prove comprese", () => {
  const problems: string[] = [];
  for (const f of text) {
    if (SELF.includes(f)) continue;
    problems.push(...scan(f, readFileSync(root + f, "utf8")));
  }
  assert.deepEqual(problems, []);
});

test("repository: gli indirizzi http(s) usano solo i nove domini delle tile, infrastruttura nota o nomi d'esempio", () => {
  const problems: string[] = [];
  for (const f of text) {
    if (SELF.includes(f)) continue;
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
  assert.deepEqual(foreignDomains("x", "prova su http://salotto.test:3000/app"), [], "dominio riservato alle prove (RFC 2606)");
  assert.equal(foreignDomains("x", "https://casa-di-luca.duckdns.org/").length, 1);
  assert.equal(foreignDomains("x", "http://pippo.local:8080").length, 1);
  assert.equal(foreignDomains("x", "http://192.168.1.20/").length, 1);
  assert.equal(foreignDomains("x", "http://169.254.169.254/").length, 1, "fuori dall'elenco dei vettori di prova");
  assert.equal(scan("x", "rete 100.100.5.5 e 169.254.9.9").length, 2);
  assert.equal(scan("x", "pubblico 100.63.0.1 e 100.128.0.1 e 169.253.0.1").length, 0);
  assert.equal(foreignDomains("test/security.test.ts", "http://169.254.169.254/latest/").length, 0, "ammesso solo dove è un vettore di prova");
  assert.equal(foreignDomains("x", "https://utente:pw@banca.it/").length, 1);
});

test("secrets: gli IPv6 locali si riconoscono, quelli pubblici e le ore no", () => {
  for (const a of ["fd12:3456:789a::1", "fc00::5", "fe80::1", "febf::2"]) assert.equal(scan("x", `host ${a} fine`).length, 1, a);
  for (const a of ["2606:4700::1", "2001:db8::1", "12:30:45", "fec0::1", "::1", "::"]) assert.deepEqual(scan("x", `ora ${a} fine`), [], a);
  assert.equal(scan("x", "192.168.1.5").length, 1);
});
