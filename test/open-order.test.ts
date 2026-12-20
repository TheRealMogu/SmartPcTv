// Aperture sovrapposte: una apertura superata non deve cambiare il sito corrente né lo zoom.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryZoomPrefs, Opener } from "../src/opener.js";
import { zoomKey } from "../src/zoomlevels.js";
import { SiteStore } from "../src/sites.js";

const deps = { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] };

async function setup(fn: (c: { opener: Opener; ids: string[]; zooms: number[]; gates: Map<string, () => void>; went: string[]; store: SiteStore }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "salotto-order-"));
  try {
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const ids = store.list().map((s) => s.id);
    const prefs = memoryZoomPrefs();
    await prefs.setSiteZoom(zoomKey(store.get(ids[0]!)!.url)!, 150);
    const zooms: number[] = [];
    const went: string[] = [];
    const gates = new Map<string, () => void>();
    // La navigazione verso un sito "lento" resta in attesa finché la prova non la sblocca.
    const slow = store.get(ids[0]!)!.url;
    const go = (url: string) => {
      went.push(url);
      return url === slow ? new Promise<void>((res) => gates.set(url, res)) : Promise.resolve();
    };
    const opener = new Opener(store, deps, { notice() {} }, go, async (p) => void zooms.push(p), prefs);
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

test("zoom lento che finisce fuori ordine: l'ultimo sito aperto ha l'ultimo zoom, e uno zoom superato in coda si salta", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-order-"));
  try {
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const [a, b, c] = store.list().map((s) => s.id) as [string, string, string];
    const prefs = memoryZoomPrefs();
    await prefs.setSiteZoom(zoomKey(store.get(a)!.url)!, 150);
    await prefs.setSiteZoom(zoomKey(store.get(c)!.url)!, 200);
    const applied: number[] = [];
    const started: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const zoom = async (p: number) => {
      started.push(p);
      if (p === 150) await gate; // lo zoom del primo sito è lento
      applied.push(p);
    };
    const o = new Opener(store, deps, { notice() {} }, async () => {}, zoom, prefs);
    const first = o.open(store.get(a)!);
    await new Promise((r) => setTimeout(r, 20));
    const mid = o.open(store.get(c)!); // arriva mentre lo zoom di A è in corso: finisce in coda...
    await new Promise((r) => setTimeout(r, 20));
    const last = o.open(store.get(b)!); // ...e viene superato prima di partire
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(started, [150], "gli altri aspettano: mai due zoom insieme");
    release();
    const [r1, r2, r3] = await Promise.all([first, mid, last]);
    assert.deepEqual(applied, [150, 100], "lo zoom superato (200) non parte; l'ultimo (100) arriva per ultimo");
    assert.equal(r1.superseded, true);
    assert.equal(r2.superseded, true);
    assert.deepEqual(r3, { ok: true });
    assert.equal(o.current()?.id, b);
    assert.equal(o.currentZoom(), 100);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
