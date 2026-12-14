// La scansione della storia: trova ciò che è stato aggiunto e poi tolto, e non scambia un errore per un "tutto a posto".
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanHistory } from "../scripts/scansione-storia.js";

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" });

async function repo() {
  const dir = await mkdtemp(join(tmpdir(), "salotto-hist-"));
  git(dir, "init", "-q");
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
}

test("storia: un dato di rete aggiunto e poi tolto si trova; un repository pulito risulta pulito", async () => {
  const r = await repo();
  try {
    await mkdir(join(r.dir, "src"));
    await writeFile(join(r.dir, "src/a.ts"), "const x = 1;\n");
    git(r.dir, "add", "."); git(r.dir, "commit", "-qm", "uno");
    assert.equal(scanHistory(r.dir).status, "ok");
    await writeFile(join(r.dir, "src/a.ts"), 'const casa = "192.168.7.20"; // vedi https://casa-mia.duckdns.org/x\n');
    git(r.dir, "commit", "-qam", "due");
    await writeFile(join(r.dir, "src/a.ts"), "const x = 1;\n");
    git(r.dir, "commit", "-qam", "tre");
    const res = scanHistory(r.dir);
    assert.equal(res.status, "hits");
    assert.ok(res.hits.some((h) => h.includes("192.168.7.20")), res.hits.join("\n"));
    assert.ok(res.hits.some((h) => h.includes("casa-mia.duckdns.org")));
    assert.equal(res.commits, 3);
  } finally { await r.done(); }
});

test("storia: clone shallow o cartella che non è un repository = errore, mai 'ok'", async () => {
  const r = await repo();
  const sh = await mkdtemp(join(tmpdir(), "salotto-shallow-"));
  const none = await mkdtemp(join(tmpdir(), "salotto-nogit-"));
  try {
    await writeFile(join(r.dir, "f.txt"), "a\n"); git(r.dir, "add", "."); git(r.dir, "commit", "-qm", "uno");
    await writeFile(join(r.dir, "f.txt"), "b\n"); git(r.dir, "commit", "-qam", "due");
    execFileSync("git", ["clone", "-q", "--depth", "1", `file://${r.dir}`, join(sh, "c")]);
    const res = scanHistory(join(sh, "c"));
    assert.equal(res.status, "error");
    assert.match(res.message, /SHALLOW/);
    assert.equal(scanHistory(none).status, "error");
  } finally { await r.done(); await rm(sh, { recursive: true, force: true }); await rm(none, { recursive: true, force: true }); }
});
