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
    // Appena scritto e illeggibile potrebbe essere in scrittura: occupato. Vecchio: rovinato, si ignora.
    assert.equal((await acquireLock(f, 1, insp(() => "salotto"))).ok, false);
    const past = new Date(Date.now() - 20_000);
    await utimes(f, past, past);
    assert.ok((await acquireLock(f, 1, insp(() => "salotto"))).ok);
    await rm(f);
    await writeFile(f, JSON.stringify({ pid: 300, token: "x", start: null }));
    const r = await acquireLock(f, 2, insp(() => "unknown"));
    assert.equal(r.ok, false);
  } finally {
    await done();
  }
});

import { utimes } from "node:fs/promises";
import type { LockFs } from "../src/instance.js";

const noLink = (code: string): LockFs => ({
  link: async () => { throw Object.assign(new Error("link non supportato"), { code }); },
});

test("filesystem senza link() (EPERM, ENOTSUP, EXDEV): ripiego O_EXCL, atomico anche con avvii simultanei", async () => {
  for (const code of ["EPERM", "ENOTSUP", "EXDEV"]) {
    const { dir, f, done } = await tmp();
    try {
      const pids = Array.from({ length: 16 }, (_, i) => 9000 + i);
      const results = await Promise.all(pids.map((p) => acquireLock(f, p, insp(() => "salotto"), noLink(code))));
      const winners = results.filter((r) => r.ok);
      assert.equal(winners.length, 1, code);
      for (const r of results) if (!r.ok) assert.ok(pids.includes(r.pid));
      const w = winners[0]!;
      if (w.ok) { await w.release(); }
      await assert.rejects(readFile(f, "utf8"));
      assert.deepEqual(await readdir(dir), [], "nessun file di servizio rimasto");
    } finally {
      await done();
    }
  }
});

test("ripiego O_EXCL: un lock ancora vuoto (in scrittura) non si scambia per vecchio", async () => {
  const { f, done } = await tmp();
  try {
    await writeFile(f, ""); // appena creato dall'altro avvio, non ancora scritto
    setTimeout(() => void writeFile(f, JSON.stringify({ pid: 4321, token: "x", start: null })), 120);
    const r = await acquireLock(f, 1, insp(() => "salotto"), noLink("EPERM"));
    assert.deepEqual(r.ok, false);
    assert.equal(!r.ok && r.pid, 4321);
  } finally {
    await done();
  }
});

test("un errore di link() diverso da quelli attesi non si maschera", async () => {
  const { f, done } = await tmp();
  try {
    await assert.rejects(acquireLock(f, 1, insp(() => "salotto"), noLink("EIO")), /link non supportato/);
  } finally {
    await done();
  }
});

test("file .tmp e .vecchio orfani si puliscono; quelli recenti e i file altrui no", async () => {
  const { dir, f, done } = await tmp();
  try {
    const old = `${f}.${"a".repeat(24)}.tmp`, oldGrave = `${f}.${"b".repeat(24)}.vecchio`;
    const fresh = `${f}.${"c".repeat(24)}.tmp`, other = join(dir, "altro.tmp"), lookalike = `${f}.zzz.tmp`;
    for (const x of [old, oldGrave, fresh, other, lookalike]) await writeFile(x, "x");
    const past = new Date(Date.now() - 120_000);
    await utimes(old, past, past);
    await utimes(oldGrave, past, past);
    const r = await acquireLock(f, 5, insp(() => "salotto"));
    assert.ok(r.ok);
    const left = (await readdir(dir)).sort();
    assert.deepEqual(left, ["altro.tmp", "salotto.lock", `salotto.lock.${"c".repeat(24)}.tmp`, "salotto.lock.zzz.tmp"].sort());
  } finally {
    await done();
  }
});

import { rename as realRename } from "node:fs/promises";

test("lock vuoto e recente = occupato (non si ruba); vuoto e vecchio = rovinato, si prende", async () => {
  const { f, done } = await tmp();
  try {
    await writeFile(f, ""); // appena creato da un altro avvio che non ha ancora scritto
    const r = await acquireLock(f, 1, insp(() => "gone"), noLink("EPERM"));
    assert.equal(r.ok, false, "giovane: occupato");
    assert.equal(await readFile(f, "utf8"), "", "non toccato");
    const past = new Date(Date.now() - 20_000);
    await utimes(f, past, past);
    const r2 = await acquireLock(f, 2, insp(() => "gone"), noLink("EPERM"));
    assert.ok(r2.ok, "vecchio: rovinato, si prende");
  } finally {
    await done();
  }
});

test("ripristino del lock spostato fallito (errore): il file non si cancella, resta conservato", async () => {
  const { dir, f, done } = await tmp();
  const orig = console.error;
  console.error = () => {};
  try {
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    let swapped = false;
    const fs: LockFs = {
      // La prima creazione trova il lock (EEXIST); poi, mentre lo spostiamo, un altro avvio ne mette uno nuovo.
      link: async (src: string) => {
        if (src.endsWith(".vecchio")) throw Object.assign(new Error("disco guasto"), { code: "EIO" });
        throw Object.assign(new Error("esiste"), { code: "EEXIST" });
      },
      rename: async (from: string, to: string) => {
        if (!swapped) { swapped = true; await writeFile(from, JSON.stringify({ pid: 777, token: "nuovo", start: null })); }
        await realRename(from, to);
      },
    };
    const r = await acquireLock(f, 1, insp((pid) => (pid === 4242 ? "gone" : "salotto")), fs);
    assert.equal(r.ok, false);
    const left = (await readdir(dir)).filter((n) => n.endsWith(".conservato"));
    assert.equal(left.length, 1, "il lock spostato resta, conservato");
    assert.equal(JSON.parse(await readFile(join(dir, left[0]!), "utf8")).pid, 777);
  } finally {
    console.error = orig;
    await done();
  }
});

test("ripristino con EEXIST normale (un altro avvio ha già rimesso un lock): il file spostato si conserva e la pulizia non lo toglie", async () => {
  const { dir, f, done } = await tmp();
  const orig = console.error;
  console.error = () => {};
  try {
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    let swapped = false;
    const fs: LockFs = {
      link: async (src: string, dest: string) => {
        if (src.endsWith(".vecchio")) await writeFile(dest, JSON.stringify({ pid: 888, token: "terzo", start: null })); // il terzo avvio arriva prima
        throw Object.assign(new Error("esiste"), { code: "EEXIST" });
      },
      rename: async (from: string, to: string) => {
        if (!swapped) { swapped = true; await writeFile(from, JSON.stringify({ pid: 777, token: "nuovo", start: null })); }
        await realRename(from, to);
      },
    };
    const r = await acquireLock(f, 1, insp((pid) => (pid === 4242 ? "gone" : "salotto")), fs);
    assert.equal(r.ok, false);
    assert.equal((await readdir(dir)).filter((n) => n.endsWith(".vecchio")).length, 0);
    const kept = (await readdir(dir)).filter((n) => n.endsWith(".conservato"));
    assert.equal(kept.length, 1, "\"exists\" non è un ripristino riuscito: non si cancella");
    assert.equal(JSON.parse(await readFile(join(dir, kept[0]!), "utf8")).pid, 777);
    // Anche vecchio di minuti, la pulizia degli orfani non lo tocca.
    const past = new Date(Date.now() - 600_000);
    await utimes(join(dir, kept[0]!), past, past);
    await acquireLock(f, 2, insp(() => "salotto"));
    assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith(".conservato")), kept);
  } finally {
    console.error = orig;
    await done();
  }
});
