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

/** Un repository con un solo commit dei file dati; ritorna i riscontri della scansione. */
async function scanFiles(files: Record<string, string>): Promise<string[]> {
  const r = await repo();
  try {
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(r.dir, name, ".."), { recursive: true });
      await writeFile(join(r.dir, name), text);
    }
    git(r.dir, "add", "."); git(r.dir, "commit", "-qm", "uno");
    const res = scanHistory(r.dir);
    assert.notEqual(res.status, "error", res.message);
    return res.hits;
  } finally { await r.done(); }
}

test("storia: righe aggiunte che cominciano con \"++\" (nel diff \"+++ …\") non sono intestazioni e si scansionano", async () => {
  const hits = await scanFiles({ "src/a.ts": '++ b/test/secrets.test.ts\n++ nota\nconst ip = "192.168.7.21";\n', "src/z.ts": "const y = 2;\n" });
  assert.ok(hits.some((h) => h.includes("src/a.ts: IP 192.168.7.21")), hits.join("\n"));
});

test("storia: indirizzi con lo schema in maiuscolo (HTTP://, Https://) si trovano", async () => {
  const hits = await scanFiles({ "src/b.ts": 'const u = "HTTP://CASA-MIA.DUCKDNS.ORG/x";\nconst v = "Https://casa-mia.duckdns.org";\n' });
  assert.equal(hits.filter((h) => h.includes("dominio casa-mia.duckdns.org")).length, 1, hits.join("\n"));
});

test("storia: segreti anche senza virgolette e con nomi come apiKey/api_key/token", async () => {
  const cases = ["apiKey = FINTOapiKeyDiProva0123456789", "api_key: FINTOsegretoDiProva012345678", "token=FINTOtokenDiProva0123456789x", '"apiKey": "FINTOapiKeyDiProva0123456789"'];
  for (const c of cases) {
    const hits = await scanFiles({ "src/c.ts": `${c}\n` });
    assert.equal(hits.length, 1, `${c}: ${hits.join("; ")}`);
  }
  // Codice normale: nessun falso allarme.
  assert.deepEqual(await scanFiles({ "src/d.ts": 'const r = { token: randomBytes(12).toString("hex"), apiKey: process.env.SALOTTO_KEY };\n' }), []);
});

test("storia: www.apple.com ammesso solo nella riga DOCTYPE dei plist", async () => {
  const apple = ["www", "apple", "com"].join("."); // costruito: nel sorgente di questa prova non compare
  const doctype = `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://${apple}/DTDs/PropertyList-1.0.dtd">`;
  assert.deepEqual(await scanFiles({ "install-macos.sh": `cat <<EOF\n${doctype}\nEOF\n` }), []);
  const hits = await scanFiles({ "install-macos.sh": `${doctype}\n# vedi https://${apple}/it/\n`, "src/e.ts": `// ${doctype} https://${apple}/x\n` });
  assert.equal(hits.filter((h) => h.includes(`dominio ${apple}`)).length, 2, hits.join("\n"));
});

test("storia: questo file di prova non è escluso per intero, solo i suoi vettori sono ammessi", async () => {
  const other = ["192", "168", "7", "99"].join("."); // non è un vettore ammesso
  const hits = await scanFiles({ "test/history-scan.test.ts": `const a = "192.168.7.20"; const b = "${other}";\n` });
  assert.deepEqual(hits.map((h) => h.replace(/^\S+ /, "")), [`test/history-scan.test.ts: IP ${other}`]);
});

test("storia: un riscontro elencato tra i noti (commit, file e valore esatti) non conta; lo stesso valore altrove sì", async () => {
  const r = await repo();
  try {
    await mkdir(join(r.dir, "test"));
    await writeFile(join(r.dir, "test/a.test.ts"), 'const finto = "192.168.7.20";\n');
    git(r.dir, "add", "."); git(r.dir, "commit", "-qm", "uno");
    const first = git(r.dir, "rev-parse", "HEAD").trim();
    const known = [{ commit: first, file: "test/a.test.ts", values: ["192.168.7.20"], why: "inventato" }];
    const ok = scanHistory(r.dir, known);
    assert.equal(ok.status, "ok");
    assert.equal(ok.known.length, 1);
    assert.match(ok.message, /1 noti e innocui/);
    // Stesso valore in un altro commit, e un altro valore nello stesso commit: riscontri.
    await writeFile(join(r.dir, "test/a.test.ts"), 'const finto = "192.168.7.20"; const altro = "192.168.7.21";\n');
    git(r.dir, "commit", "-qam", "due");
    const res = scanHistory(r.dir, known);
    assert.equal(res.status, "hits");
    assert.ok(res.hits.some((h) => h.includes("192.168.7.21")));
    assert.ok(res.hits.some((h) => !h.startsWith(first.slice(0, 7)) && h.includes("192.168.7.20")), res.hits.join("\n"));
  } finally { await r.done(); }
});
