import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyZoom, normalizeZoom, stepZoom, ZOOMS } from "../src/zoom.js";
import { memoryZoomPrefs, Opener, type ZoomPrefs } from "../src/opener.js";
import { zoomKey } from "../src/zoomlevels.js";
import { TV_URL } from "../src/config.js";
import { SiteStore } from "../src/sites.js";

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

async function withOpener(fn: (o: { opener: Opener; store: SiteStore; zooms: number[]; changes: number[]; ids: string[]; prefs: ZoomPrefs; page: { url: string | null } }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "salotto-zoom-"));
  try {
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const zooms: number[] = [];
    const changes: number[] = [];
    const prefs = memoryZoomPrefs(150);
    const page: { url: string | null } = { url: null };
    const opener = new Opener(
      store,
      { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] },
      { notice() {} },
      async (u) => void (page.url = u),
      async (p) => void zooms.push(p),
      prefs,
      async () => page.url,
    );
    opener.onChanged = () => changes.push(changes.length);
    await fn({ opener, store, zooms, changes, ids: store.list().map((s) => s.id), prefs, page });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("opener: all'apertura vale lo zoom del dominio (o quello di partenza) e sulla home torna 100", () =>
  withOpener(async ({ opener, store, zooms, ids, prefs }) => {
    await prefs.setSiteZoom(zoomKey(store.get(ids[0]!)!.url)!, 200);
    await opener.open(store.get(ids[0]!)!);
    assert.deepEqual(zooms, [200]);
    assert.equal(opener.currentZoom(), 200);
    // Un altro dominio non eredita quello del precedente: livello di partenza.
    await opener.open(store.get(ids[1]!)!);
    assert.deepEqual(zooms, [200, 150]);
    opener.leaveSite();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(zooms, [200, 150, 100]);
    assert.equal(opener.current(), undefined);
    assert.equal(opener.currentZoom(), 100);
  }));

test("opener: + e − cambiano e ricordano lo zoom del dominio della pagina aperta", () =>
  withOpener(async ({ opener, store, zooms, ids, prefs, page }) => {
    assert.equal(await opener.adjustZoom(1), null, "sulla home non c'è nulla da ingrandire");
    await opener.open(store.get(ids[0]!)!);
    const k0 = zoomKey(store.get(ids[0]!)!.url)!;
    const k1 = zoomKey(store.get(ids[1]!)!.url)!;
    assert.equal(await opener.adjustZoom(1), 175);
    assert.equal(await opener.adjustZoom(1), 200);
    assert.equal(await opener.adjustZoom(1), 200, "fermo al massimo");
    assert.equal(prefs.zoomFor(k0), 200);
    assert.equal(prefs.zoomFor(k1), 150);
    assert.equal(await opener.adjustZoom(-1), 175);
    // Un link porta altrove: il livello vale per il nuovo dominio, il primo resta.
    page.url = "https://altro.example/x";
    assert.equal(await opener.adjustZoom(-1), 125);
    assert.equal(prefs.zoomFor("altro.example"), 125);
    assert.equal(prefs.zoomFor(k0), 175);
    assert.equal(zooms.at(-1), 125);
    // Pagina della TV (home) aperta senza passare da Home: nessuno zoom.
    page.url = TV_URL;
    assert.equal(await opener.adjustZoom(1), null);
    // La lettura dell'indirizzo fallisce: vale il dominio noto.
    page.url = null;
    assert.equal(await opener.adjustZoom(1), 150);
    assert.equal(prefs.zoomFor("altro.example"), 150);
  }));

test("opener: se lo zoom non si applica il sito si apre lo stesso", () =>
  withOpener(async ({ store, ids }) => {
    const o = new Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {} }, async () => {}, async () => { throw new Error("Chrome non risponde"); });
    const r = await o.open(store.get(ids[0]!)!);
    assert.equal(r.ok, true);
    assert.equal(o.current()?.id, ids[0]);
  }));
