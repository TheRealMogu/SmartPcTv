// Prova con un Chrome/Chromium VERO (niente finti). Saltata se non se ne trova uno.
// Cerca: SALOTTO_CHROME, google-chrome-stable, chromium, /opt/pw-browsers/*/chrome-linux*/chrome.
// Chrome parte headless e senza sandbox (serve come root e senza display): è solo per la prova.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function findChrome(): string | null {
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

const bin = findChrome();

test("Chrome reale: avvio con porta 0, DevToolsActivePort nel profilo, identità, scheda gestita, riaggancio, chiusura", { skip: bin ? false : "nessun Chrome/Chromium trovato" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-real-"));
  const wrapper = join(dir, "chrome.sh");
  writeFileSync(wrapper, `#!/bin/sh\nexec "${bin}" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage "$@"\n`);
  chmodSync(wrapper, 0o755);
  process.env.SALOTTO_DIR = join(dir, "dati");
  process.env.SALOTTO_CHROME = wrapper;
  process.env.SALOTTO_PORT = "3998";
  const tv = createServer((_, res) => res.setHeader("content-type", "text/html").end("<title>prova</title>"));
  await new Promise<void>((r) => tv.listen(3998, "127.0.0.1", () => r()));
  const c = await import("../src/chrome.js");
  const cfg = await import("../src/config.js");
  const dt = await import("../src/devtools.js");
  try {
    assert.equal(await c.ensureChrome(), true, c.lastChromeError ?? "");
    const file = await readFile(join(await c.resolveProfile(), "DevToolsActivePort"), "utf8");
    const parsed = c.parseActivePort(file)!;
    assert.ok(parsed, "Chrome vero ha scritto DevToolsActivePort");
    assert.equal(dt.debugState.port, parsed.port);
    assert.notEqual(parsed.port, 9222, "porta scelta dal sistema");
    // La scheda gestita è quella sulla home di Salotto
    const r = (await c.cdp("Runtime.evaluate", { expression: "location.href", returnByValue: true })) as { result?: { value?: string } };
    assert.ok(c.isHomeUrl(r.result?.value ?? ""), r.result?.value);
    // Riaggancio: un secondo ensureChrome trova lo stesso Chrome e non ne lancia un altro
    const before = dt.debugState.port;
    dt.debugState.port = null; // come se Salotto fosse appena ripartito: la porta si riscopre dal file
    assert.equal(await c.ensureChrome(), true);
    assert.equal(dt.debugState.port, before);
    // Chiusura ordinata
    assert.equal(await c.quitChrome(), true);
    let gone = false;
    for (let i = 0; i < 40 && !gone; i++) { await new Promise((r2) => setTimeout(r2, 250)); gone = !(await c.chromeAlive()); }
    assert.ok(gone, "Chrome chiuso");
    // Dopo la chiusura il file potrebbe restare: l'identità lo scarta (porta muta) e il successivo avvio riparte
    assert.equal(await c.ensureChrome(), true, c.lastChromeError ?? "");
    assert.equal(await c.quitChrome(), true);

    // Migrazione: Chrome già aperto sullo stesso profilo SENZA DevToolsActivePort (come quello della versione
    // precedente, porta fissa). Salotto non deve lanciarne un secondo (verrebbe passato al primo).
    const profile = await c.resolveProfile();
    const free = async () => { for (let i = 0; i < 60 && (await c.profileUser(profile)); i++) await new Promise((r2) => setTimeout(r2, 250)); };
    await free();
    const holders: ChildProcess[] = [];
    const openOld = async (args: string[], cwd?: string) => {
      const p = spawn(wrapper, [...args, "about:blank"], { cwd, stdio: "ignore" });
      holders.push(p);
      for (let i = 0; i < 60; i++) {
        const lock = await readlink(join(profile, "SingletonLock")).catch(() => "");
        if (lock.endsWith(`-${p.pid}`)) break;
        await new Promise((r2) => setTimeout(r2, 250));
      }
      assert.ok((await readlink(join(profile, "SingletonLock"))).endsWith(`-${p.pid}`), "il Chrome aperto a mano tiene il profilo");
      return p;
    };
    const dead = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;
    try {
      // 1) Profilo indicato in modo non verificabile (percorso relativo): solo il messaggio, nessun secondo Chrome.
      const odd = await openOld(["--user-data-dir=chrome-profile", "--remote-debugging-port=0"], cfg.CONFIG_DIR);
      await rm(join(profile, "DevToolsActivePort"), { force: true }); // il file di questo Chrome sparisce: non verificabile
      assert.equal(await c.ensureChrome(), false);
      assert.match(c.lastChromeError ?? "", /Chiudi Chrome di Salotto e riavvia/);
      await new Promise((r2) => setTimeout(r2, 1000));
      assert.ok(!dead(odd), "non chiuso: non si è potuto verificare che usi esattamente il profilo dedicato");
      assert.ok((await readlink(join(profile, "SingletonLock"))).endsWith(`-${odd.pid}`), "nessun secondo Chrome ha preso il profilo");
      await rm(join(profile, "DevToolsActivePort")).then(() => assert.fail("nessun DevToolsActivePort nuovo"), () => {});
      odd.kill("SIGTERM");
      await new Promise((r2) => (dead(odd) ? r2(null) : odd.once("exit", r2)));
      await free();
      // 2) Il Chrome della versione precedente (profilo dedicato, porta fissa, nessun file): Salotto lo chiude e rilancia.
      const old = await openOld([`--user-data-dir=${profile}`, "--remote-debugging-port=39222", "--remote-debugging-address=127.0.0.1"]);
      await new Promise((r2) => setTimeout(r2, 1000));
      assert.equal(existsSync(join(profile, "DevToolsActivePort")), false, "con la porta fissa Chrome non scrive il file");
      assert.equal(await c.ensureChrome(), true, c.lastChromeError ?? "");
      await new Promise((r2) => (dead(old) ? r2(null) : old.once("exit", r2)));
      assert.ok(dead(old), "il vecchio Chrome è stato chiuso");
      assert.notEqual(dt.debugState.port, 39222);
      assert.equal(await c.quitChrome(), true);
    } finally {
      for (const p of holders) if (!dead(p)) p.kill("SIGKILL");
    }
  } finally {
    tv.close();
    try { execFileSync("pkill", ["-f", join(dir, "dati")]); } catch { /* già chiuso */ }
    await new Promise((r) => setTimeout(r, 500));
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
  void cfg;
});
