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

import { link, rename } from "node:fs/promises";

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

test("presa: se sotto la presa il lock non è più quello vecchio (un altro avvio l'ha già sostituito) non si tocca", async () => {
  const { dir, f, done } = await tmp();
  try {
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    const fs: LockFs = {
      link: async (src: string, dest: string) => {
        // Proprio mentre si prende la presa, un altro avvio ha tolto il vecchio e messo il suo.
        if (dest.endsWith(".presa")) await writeFile(f, JSON.stringify({ pid: 777, token: "nuovo", start: null }));
        await link(src, dest);
      },
    };
    const r = await acquireLock(f, 1, insp((pid) => (pid === 4242 ? "gone" : "salotto")), fs);
    assert.equal(r.ok, false);
    assert.equal(JSON.parse(await readFile(f, "utf8")).token, "nuovo", "il lock dell'altro resta");
    assert.deepEqual((await readdir(dir)).sort(), ["salotto.lock"], "nessuna presa né file temporanei rimasti");
  } finally {
    await done();
  }
});

test("presa abbandonata da un avvio morto: dopo 10 s si toglie; recente: il lock vecchio resta finché non si libera", async () => {
  const { dir, f, done } = await tmp();
  try {
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    await writeFile(`${f}.presa`, JSON.stringify({ pid: 9, token: "morto", start: null }));
    const past = new Date(Date.now() - 20_000);
    await utimes(`${f}.presa`, past, past);
    const r = await acquireLock(f, 1, insp((pid) => (pid === 4242 ? "gone" : "salotto")));
    assert.ok(r.ok, "presa abbandonata: tolta, lock vecchio sostituito");
    assert.deepEqual((await readdir(dir)).sort(), ["salotto.lock"]);
    if (r.ok) r.releaseSync();
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    await writeFile(`${f}.presa`, JSON.stringify({ pid: 9, token: "occupata", start: null }));
    await assert.rejects(acquireLock(f, 2, insp((pid) => (pid === 4242 ? "gone" : "salotto"))), /non riesco a prendere il lock/);
    assert.equal(JSON.parse(await readFile(f, "utf8")).token, "vecchio", "senza presa non si toglie nulla");
  } finally {
    await done();
  }
});

test("gara ripetibile: tre avvii sopra un lock vecchio, uno lento a decidere — mai due vincitori", async () => {
  // B legge il lock vecchio e lo giudica tale, ma è lento: nel frattempo A lo sostituisce col suo.
  // Prima della correzione B spostava via il lock FRESCO di A, e nell'istante in cui il file mancava
  // C ne creava uno: A e C credevano entrambi di essere l'unica istanza.
  const { f, done } = await tmp();
  const orig = console.error;
  console.error = () => {};
  try {
    await writeFile(f, JSON.stringify({ pid: 4242, token: "vecchio", start: null }));
    let aWon!: () => void;
    const aWonP = new Promise<void>((r) => (aWon = r));
    let bMoved!: () => void;
    const bMovedP = new Promise<void>((r) => (bMoved = r));
    let cDone!: () => void;
    const cDoneP = new Promise<void>((r) => (cDone = r));
    const plain = insp((pid) => (pid === 4242 ? "gone" : "salotto"));
    // B: il giudizio sul vecchio proprietario arriva solo dopo che A ha vinto.
    const slow: Inspector = { startTime: async () => null, verdict: async (pid) => { if (pid === 4242) await aWonP; return pid === 4242 ? "gone" : "salotto"; } };
    // Se B sposta il lock (vecchio comportamento), C entra mentre il file manca.
    const bFs = { link: (a: string, b: string) => link(a, b), rename: async (a: string, b: string) => { await rename(a, b); bMoved(); await cDoneP; } } as LockFs;
    const bP = acquireLock(f, 200, slow, bFs);
    const a = await acquireLock(f, 100, plain);
    assert.ok(a.ok, "A prende il lock vecchio");
    aWon();
    // C parte quando B ha spostato il file, oppure (dopo la correzione) quando B ha finito.
    const c = await Promise.race([bMovedP.then(() => acquireLock(f, 300, plain)), bP.then(() => acquireLock(f, 300, plain))]);
    cDone();
    const b = await bP;
    const winners = [a, b, c].filter((r) => r.ok);
    assert.equal(winners.length, 1, `vincitori: ${[a, b, c].map((r, i) => (r.ok ? "ABC"[i] : "")).join("")}`);
    assert.equal(JSON.parse(await readFile(f, "utf8")).token, (winners[0] as { token: string }).token, "il file è del vincitore");
  } finally {
    console.error = orig;
    await done();
  }
});
