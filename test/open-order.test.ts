// Aperture sovrapposte: una apertura superata non deve cambiare il sito corrente né lo zoom.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Opener } from "../src/opener.js";
import { SiteStore } from "../src/sites.js";

const deps = { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] };

async function setup(fn: (c: { opener: Opener; ids: string[]; zooms: number[]; gates: Map<string, () => void>; went: string[]; store: SiteStore }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "salotto-order-"));
  try {
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const ids = store.list().map((s) => s.id);
    await store.update(ids[0]!, { zoom: 150 });
    const zooms: number[] = [];
    const went: string[] = [];
    const gates = new Map<string, () => void>();
    // La navigazione verso un sito "lento" resta in attesa finché la prova non la sblocca.
    const slow = store.get(ids[0]!)!.url;
    const go = (url: string) => {
      went.push(url);
      return url === slow ? new Promise<void>((res) => gates.set(url, res)) : Promise.resolve();
    };
    const opener = new Opener(store, deps, { notice() {} }, go, async (p) => void zooms.push(p));
    await fn({ opener, ids, zooms, gates, went, store });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("due aperture che finiscono fuori ordine: vince l'ultima richiesta", () =>
  setup(async ({ opener, ids, zooms, gates, store }) => {
    const first = opener.open(store.get(ids[0]!)!); // lenta, con zoom 150
    await new Promise((r) => setImmediate(r));
    const second = opener.open(store.get(ids[1]!)!); // rapida
    assert.deepEqual(await second, { ok: true });
    assert.equal(opener.current()?.id, ids[1]);
    assert.deepEqual(zooms, [100]);
    // Ora la prima finisce: non deve toccare né il sito corrente né lo zoom.
    gates.get(store.get(ids[0]!)!.url)!();
    const r = await first;
    assert.equal(r.ok, false);
    assert.equal(r.superseded, true);
    assert.equal(opener.current()?.id, ids[1]);
    assert.equal(opener.currentZoom(), 100);
    assert.deepEqual(zooms, [100]);
  }));

test("Home o Indietro (cancel) durante l'apertura: nessun sito risulta aperto", () =>
  setup(async ({ opener, ids, zooms, gates, store }) => {
    const p = opener.open(store.get(ids[0]!)!);
    await new Promise((r) => setImmediate(r));
    opener.cancel();
    gates.get(store.get(ids[0]!)!.url)!();
    assert.equal((await p).superseded, true);
    assert.equal(opener.current(), undefined);
    assert.deepEqual(zooms, []);
  }));

test("apertura singola: invariata", () =>
  setup(async ({ opener, ids, zooms, store }) => {
    assert.deepEqual(await opener.open(store.get(ids[1]!)!), { ok: true });
    assert.equal(opener.current()?.id, ids[1]);
    assert.deepEqual(zooms, [100]);
  }));
