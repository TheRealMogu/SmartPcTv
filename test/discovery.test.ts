// Scoperta del dominio: più record A, solo AAAA, nei limiti di tentativi.
import { test } from "node:test";
import assert from "node:assert/strict";
import { discover, realDiscoveryDeps, MAX_IPS_PER_HOST, type DiscoveryDeps } from "../src/discovery.js";

// Indirizzi pubblici di esempio (nomi d'esempio documentati), non reti dell'utente.
const A1 = "93.184.216.34", A2 = "93.184.216.35", A3 = "93.184.216.36";
const V6 = "2606:2800:220:1:248:1893:25c8:1946";

const opts = (hosts: string[]) => ({ base: "esempio", tlds: hosts, matches: () => true });

test("discovery: se il primo indirizzo non risponde si prova il secondo", async () => {
  const tried: string[] = [];
  const deps: DiscoveryDeps = {
    dns: async () => [A1, A2, A3],
    tcp: async (ip) => (tried.push(ip), ip === A2),
    page: async () => true,
  };
  assert.deepEqual(await discover(deps, opts(["it"])), ["esempio.it"]);
  assert.deepEqual(tried, [A1, A2], "si ferma al primo che risponde");
});

test("discovery: nessun indirizzo risponde → il nome è scartato, e i tentativi hanno un tetto", async () => {
  const tried: string[] = [];
  const many = Array.from({ length: 10 }, (_, i) => `93.184.217.${i + 1}`);
  const deps: DiscoveryDeps = { dns: async () => many, tcp: async (ip) => (tried.push(ip), false), page: async () => true };
  assert.deepEqual(await discover(deps, opts(["it"])), []);
  assert.equal(tried.length, MAX_IPS_PER_HOST);
});

test("discovery: il budget ferma i tentativi sugli altri indirizzi", async () => {
  const tried: string[] = [];
  const deps: DiscoveryDeps = {
    dns: async () => [A1, A2, A3],
    tcp: async (ip) => { tried.push(ip); await new Promise((r) => setTimeout(r, 60)); return false; },
    page: async () => true,
  };
  await discover(deps, { ...opts(["it"]), budgetMs: 80 });
  assert.ok(tried.length < 3, `tentativi: ${tried.length}`);
});

const fakeDns = (v4: string[] | Error, v6: string[] | Error) => ({
  resolve4: async () => { if (v4 instanceof Error) throw v4; return v4; },
  resolve6: async () => { if (v6 instanceof Error) throw v6; return v6; },
});

test("dns vero (finto): più record A, A e AAAA insieme, solo AAAA", async () => {
  const page = async () => true;
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns([A1, A2], new Error("ENODATA"))).dns("x"), [A1, A2]);
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns([A1], [V6])).dns("x"), [A1, V6], "IPv4 prima, poi IPv6");
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns(new Error("ENODATA"), [V6])).dns("x"), [V6], "solo AAAA");
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns(new Error("ENOTFOUND"), new Error("ENOTFOUND"))).dns("x"), []);
});

test("dns vero (finto): un solo indirizzo privato, IPv4 o IPv6, scarta il nome", async () => {
  const page = async () => true;
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns([A1, "10.0.0.5"], [])).dns("x"), []);
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns([], [V6, "fd00::1"])).dns("x"), []);
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns([], ["::1"])).dns("x"), []);
  assert.deepEqual(await realDiscoveryDeps(page, fakeDns([], ["fe80::1"])).dns("x"), []);
});

test("discovery solo AAAA: arriva fino alla pagina", async () => {
  const deps = realDiscoveryDeps(async () => true, fakeDns(new Error("ENODATA"), [V6]));
  const tried: string[] = [];
  const full: DiscoveryDeps = { ...deps, tcp: async (ip) => (tried.push(ip), true) };
  assert.deepEqual(await discover(full, opts(["it"])), ["esempio.it"]);
  assert.deepEqual(tried, [V6]);
});

import { interleave } from "../src/discovery.js";

test("discovery: IPv4 e IPv6 a turno, così quattro IPv4 morti non nascondono un IPv6 vivo", async () => {
  const v4 = ["93.184.217.1", "93.184.217.2", "93.184.217.3", "93.184.217.4"];
  assert.deepEqual(interleave([...v4, V6]), [v4[0], V6, v4[1], v4[2], v4[3]]);
  assert.deepEqual(interleave([V6, "2606:2800:220:1::2"]), [V6, "2606:2800:220:1::2"]);
  const tried: string[] = [];
  const deps: DiscoveryDeps = { dns: async () => [...v4, V6], tcp: async (ip) => (tried.push(ip), ip === V6), page: async () => true };
  assert.deepEqual(await discover(deps, opts(["it"])), ["esempio.it"]);
  assert.deepEqual(tried, [v4[0], V6], "l'IPv6 viene provato al secondo tentativo");
});

test("discovery: a budget esaurito non parte nessun nuovo tentativo", async () => {
  const tried: string[] = [];
  const deps: DiscoveryDeps = {
    dns: async () => { await new Promise((r) => setTimeout(r, 60)); return [A1, A2]; },
    tcp: async (ip) => (tried.push(ip), false),
    page: async () => true,
  };
  await discover(deps, { ...opts(["it", "com", "net"]), budgetMs: 30 });
  assert.deepEqual(tried, [], "il DNS ha finito oltre il budget: nessun TCP");
});

test("discovery: un tentativo già partito non trattiene la scoperta oltre il budget", async () => {
  const deps: DiscoveryDeps = {
    dns: async () => [A1],
    tcp: () => new Promise<boolean>(() => {}), // non risponde mai
    page: async () => true,
  };
  const t0 = Date.now();
  assert.deepEqual(await discover(deps, { ...opts(["it"]), budgetMs: 150, tcpTimeoutMs: 60_000 }), []);
  assert.ok(Date.now() - t0 < 1000, `tornata dopo ${Date.now() - t0} ms`);
  // Annullamento: stessa cosa
  const ctl = new AbortController();
  const p = discover({ ...deps, dns: () => new Promise<string[]>(() => {}) }, { ...opts(["it"]), budgetMs: 60_000, signal: ctl.signal });
  setTimeout(() => ctl.abort(), 50);
  assert.deepEqual(await p, []);
});
