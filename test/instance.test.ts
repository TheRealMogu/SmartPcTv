// Istanza unica: acquisizione atomica, proprietario verificabile, rilascio solo se il lock è ancora nostro.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireLock, type Inspector, type Verdict } from "../src/instance.js";

const insp = (v: (pid: number) => Verdict, start: (pid: number) => string | null = () => null): Inspector => ({
  verdict: async (pid) => v(pid),
  startTime: async (pid) => start(pid),
});

async function tmp() {
  const dir = await mkdtemp(join(tmpdir(), "salotto-lock-"));
  return { dir, f: join(dir, "salotto.lock"), done: () => rm(dir, { recursive: true, force: true }) };
}

test("avvii simultanei: ne vince uno solo, gli altri vedono il suo pid", async () => {
  const { dir, f, done } = await tmp();
  try {
    const pids = Array.from({ length: 24 }, (_, i) => 5000 + i);
    const results = await Promise.all(pids.map((p) => acquireLock(f, p, insp(() => "salotto"))));
    const winners = results.map((r, i) => (r.ok ? pids[i]! : null)).filter((x) => x !== null);
    assert.equal(winners.length, 1);
    for (const r of results) if (!r.ok) assert.equal(r.pid, winners[0]);
    assert.equal(JSON.parse(await readFile(f, "utf8")).pid, winners[0]);
    assert.deepEqual((await readdir(dir)).filter((n) => n !== "salotto.lock"), [], "nessun file di servizio rimasto");
  } finally {
    await done();
  }
});

test("avvii simultanei sopra un lock vecchio: ne vince uno solo", async () => {
  const { f, done } = await tmp();
  try {
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    for (let round = 0; round < 5; round++) {
      const pids = Array.from({ length: 16 }, (_, i) => 7000 + i);
      const results = await Promise.all(pids.map((p) => acquireLock(f, p, insp((pid) => (pid === 4242 ? "gone" : "salotto")))));
      assert.equal(results.filter((r) => r.ok).length, 1, `giro ${round}`);
      const w = results.find((r) => r.ok);
      if (w?.ok) w.releaseSync();
      await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    }
  } finally {
    await done();
  }
});

test("release: toglie solo se il lock è ancora nostro", async () => {
  const { f, done } = await tmp();
  try {
    const a = await acquireLock(f, 100, insp(() => "salotto"));
    assert.ok(a.ok);
    // Un altro avvio ha ripreso il lock (per esempio dopo che il nostro era sembrato vecchio).
    await writeFile(f, JSON.stringify({ pid: 200, token: "altro", start: null }));
    if (a.ok) await a.release();
    assert.equal(JSON.parse(await readFile(f, "utf8")).pid, 200, "il lock dell'altro non si tocca");
    if (a.ok) a.releaseSync();
    assert.equal(JSON.parse(await readFile(f, "utf8")).pid, 200);
  } finally {
    await done();
  }
});

test("release: il proprio lock si toglie, e si può riprendere", async () => {
  const { f, done } = await tmp();
  try {
    const a = await acquireLock(f, 100, insp(() => "salotto"));
    assert.ok(a.ok);
    if (a.ok) await a.release();
    await assert.rejects(readFile(f, "utf8"));
    assert.ok((await acquireLock(f, 101, insp(() => "salotto"))).ok);
  } finally {
    await done();
  }
});

test("pid riusato da un altro programma o da un altro processo: il lock vecchio si ignora", async () => {
  const { f, done } = await tmp();
  try {
    await writeFile(f, JSON.stringify({ pid: 300, token: "x", start: "111" }));
    // Il pid 300 è vivo ma la sua riga di comando non è Salotto.
    assert.ok((await acquireLock(f, 1, insp(() => "other"))).ok);
    await rm(f);
    await writeFile(f, JSON.stringify({ pid: 300, token: "x", start: "111" }));
    // Riga di comando compatibile, ma è partito in un altro momento: non è lo stesso processo.
    assert.ok((await acquireLock(f, 2, insp(() => "salotto", () => "222"))).ok);
    await rm(f);
    await writeFile(f, JSON.stringify({ pid: 300, token: "x", start: "111" }));
    // Stesso istante di avvio: è proprio lui.
    const r = await acquireLock(f, 3, insp(() => "salotto", () => "111"));
    assert.deepEqual(r.ok, false);
  } finally {
    await done();
  }
});

test("lock illeggibile o troncato: si ignora; processo non verificabile: nel dubbio si cede", async () => {
  const { f, done } = await tmp();
  try {
    await writeFile(f, '{"pid": 12');
    assert.ok((await acquireLock(f, 1, insp(() => "salotto"))).ok);
    await rm(f);
    await writeFile(f, JSON.stringify({ pid: 300, token: "x", start: null }));
    const r = await acquireLock(f, 2, insp(() => "unknown"));
    assert.equal(r.ok, false);
  } finally {
    await done();
  }
});
