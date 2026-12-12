import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyZoom, normalizeZoom, stepZoom, ZOOMS } from "../src/zoom.js";
import { Opener } from "../src/opener.js";
import { SiteStore } from "../src/sites.js";
import { DEFAULT_SETTINGS, normalizeQuickKeys, SettingsStore } from "../src/settings.js";

test("livelli di zoom: solo quelli offerti, il resto vale 100", () => {
  assert.deepEqual([...ZOOMS], [100, 125, 150, 175, 200]);
  assert.equal(normalizeZoom(150), 150);
  for (const bad of [0, 110, 250, -1, "150", null, undefined, NaN]) assert.equal(normalizeZoom(bad), 100);
});

test("stepZoom sale e scende di un livello e si ferma ai limiti", () => {
  assert.equal(stepZoom(100, 1), 125);
  assert.equal(stepZoom(175, 1), 200);
  assert.equal(stepZoom(200, 1), 200);
  assert.equal(stepZoom(100, -1), 100);
  assert.equal(stepZoom(150, -1), 125);
  assert.equal(stepZoom(999, 1), 125); // valore sconosciuto = 100
});

function fakeCdp(viewport = { clientWidth: 1920, clientHeight: 1080 }, dpr = 1) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const send = async (m: string, p?: Record<string, unknown>) => {
    calls.push([m, p]);
    if (m === "Page.getLayoutMetrics") return { cssVisualViewport: viewport };
    if (m === "Runtime.evaluate") return { result: { value: dpr } };
    return {};
  };
  return { calls, send };
}

test("applyZoom: 100 toglie solo la sostituzione", async () => {
  const f = fakeCdp();
  await applyZoom(100, f.send);
  assert.deepEqual(f.calls.map((c) => c[0]), ["Emulation.clearDeviceMetricsOverride"]);
});

test("applyZoom: la finestra logica si restringe e i pixel si ingrandiscono dello stesso fattore", async () => {
  const f = fakeCdp({ clientWidth: 1920, clientHeight: 1080 }, 1);
  await applyZoom(150, f.send);
  const set = f.calls.find((c) => c[0] === "Emulation.setDeviceMetricsOverride")!;
  assert.equal(set[1]!.width, 1280);
  assert.equal(set[1]!.height, 720);
  assert.equal(set[1]!.deviceScaleFactor, 1.5);
  assert.equal(set[1]!.mobile, false);
  // La misura si prende dopo aver tolto un'eventuale sostituzione precedente.
  assert.equal(f.calls[0]![0], "Emulation.clearDeviceMetricsOverride");
});

test("applyZoom: un valore non valido vale 100; finestra illeggibile non cambia nulla", async () => {
  const a = fakeCdp();
  await applyZoom(137, a.send);
  assert.equal(a.calls.some((c) => c[0] === "Emulation.setDeviceMetricsOverride"), false);
  const b = fakeCdp({ clientWidth: 0, clientHeight: 0 });
  await applyZoom(200, b.send);
  assert.equal(b.calls.some((c) => c[0] === "Emulation.setDeviceMetricsOverride"), false);
});

async function withOpener(fn: (o: { opener: Opener; store: SiteStore; zooms: number[]; changes: number[]; ids: string[] }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "salotto-zoom-"));
  try {
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const zooms: number[] = [];
    const changes: number[] = [];
    const opener = new Opener(
      store,
      { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] },
      { notice() {} },
      async () => {},
      async (p) => void zooms.push(p),
    );
    opener.onChanged = () => changes.push(changes.length);
    await fn({ opener, store, zooms, changes, ids: store.list().map((s) => s.id) });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("opener: lo zoom del sito si applica all'apertura e torna 100 sulla home", () =>
  withOpener(async ({ opener, store, zooms, ids }) => {
    await store.update(ids[0]!, { zoom: 150 });
    await opener.open(store.get(ids[0]!)!);
    assert.deepEqual(zooms, [150]);
    assert.equal(opener.currentZoom(), 150);
    // Un altro sito a 100% non eredita quello del precedente.
    await opener.open(store.get(ids[1]!)!);
    assert.deepEqual(zooms, [150, 100]);
    opener.leaveSite();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(zooms, [150, 100, 100]);
    assert.equal(opener.current(), undefined);
  }));

test("opener: + e − cambiano e salvano lo zoom solo del sito aperto", () =>
  withOpener(async ({ opener, store, zooms, ids }) => {
    assert.equal(await opener.adjustZoom(1), null, "sulla home non c'è nulla da ingrandire");
    await opener.open(store.get(ids[0]!)!);
    assert.equal(await opener.adjustZoom(1), 125);
    assert.equal(await opener.adjustZoom(1), 150);
    assert.equal(store.get(ids[0]!)!.zoom, 150);
    assert.equal(store.get(ids[1]!)!.zoom, undefined);
    assert.equal(await opener.adjustZoom(-1), 125);
    assert.equal(await opener.adjustZoom(-1), 100);
    assert.equal(store.get(ids[0]!)!.zoom, undefined, "a 100 il campo sparisce");
    assert.equal(await opener.adjustZoom(-1), 100);
    assert.equal(zooms.at(-1), 100);
  }));

test("opener: se lo zoom non si applica il sito si apre lo stesso", () =>
  withOpener(async ({ store, ids }) => {
    const o = new Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {} }, async () => {}, async () => { throw new Error("Chrome non risponde"); });
    const r = await o.open(store.get(ids[0]!)!);
    assert.equal(r.ok, true);
    assert.equal(o.current()?.id, ids[0]);
  }));

test("tasti rapidi: predefinito tutti i siti, valori sbagliati ignorati", () => {
  assert.deepEqual(DEFAULT_SETTINGS.quickKeys, { enabled: true, ids: null });
  assert.deepEqual(normalizeQuickKeys({ enabled: false, ids: ["a", "a", 3, "b"] }), { enabled: false, ids: ["a", "b"] });
  assert.deepEqual(normalizeQuickKeys({ ids: null }, { enabled: false, ids: ["x"] }), { enabled: false, ids: null });
  assert.deepEqual(normalizeQuickKeys("boh"), DEFAULT_SETTINGS.quickKeys);
  assert.deepEqual(normalizeQuickKeys({ enabled: "sì", ids: "tutti" }), DEFAULT_SETTINGS.quickKeys);
});

test("tasti rapidi: si salvano e si rileggono dal file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-qk-"));
  try {
    const file = join(dir, "settings.json");
    const a = new SettingsStore(file);
    await a.load();
    assert.deepEqual(a.get().quickKeys, { enabled: true, ids: null });
    await a.update({ quickKeys: { enabled: true, ids: ["x", "y"] } });
    const b = new SettingsStore(file);
    await b.load();
    assert.deepEqual(b.get().quickKeys, { enabled: true, ids: ["x", "y"] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
