// Nel repository non devono finire dati veri della rete di casa, token o file privati.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname;
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const text = tracked.filter((f) => !/\.(png|jpg|ico|woff2?)$/.test(f) && f !== "package-lock.json");

test("repository: nessun file privato tracciato (token, dispositivi, impostazioni, profilo, foto)", () => {
  const bad = tracked.filter((f) => /(^|\/)(local\.token|auth\.json|devices\.json|settings\.json|sites\.json|background\.jpg|\.env[^/]*|.*\.pem|.*\.key|.*\.rovinato)$|chrome-profile\//.test(f));
  assert.deepEqual(bad, []);
});

test("repository: nessun MAC, IP di rete locale o token veri nei file (le prove usano valori d'esempio)", () => {
  const macOk = /^(00:00:00:00:00:00|aa:bb:cc:dd:ee:ff|ff:ff:ff:ff:ff:ff)$/i;
  const problems: string[] = [];
  for (const f of text) {
    if (f.startsWith("test/")) continue; // le prove contengono indirizzi d'esempio apposta
    const t = readFileSync(root + f, "utf8");
    for (const m of t.matchAll(/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi)) if (!macOk.test(m[0])) problems.push(`${f}: MAC ${m[0]}`);
    for (const m of t.matchAll(/\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g)) problems.push(`${f}: IP ${m[0]}`);
    for (const m of t.matchAll(/(?:token|secret|password|bearer)["']?\s*[:=]\s*["'][A-Za-z0-9_-]{24,}["']/gi)) problems.push(`${f}: ${m[0].slice(0, 20)}…`);
  }
  assert.deepEqual(problems, []);
});
