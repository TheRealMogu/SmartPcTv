import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyZoom, normalizeZoom, SETTINGS_URL, stepZoom, ZOOMS, type BrowserLink } from "../src/zoom.js";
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

/** Un browser finto: la pagina delle impostazioni è pronta dopo `notReady` letture; `accept` = Chrome accetta lo zoom. */
function fakeBrowser({ notReady = 0, accept = true as unknown } = {}) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  let closed = 0;
  const open = async (): Promise<BrowserLink> => ({
    send: async (m, p) => {
      calls.push([m, p]);
      if (m === "Target.createTarget") return { targetId: "T" };
      if (m === "Target.attachToTarget") return { sessionId: "S" };
      if (m !== "Runtime.evaluate") return {};
      if (!String(p!.expression).startsWith("typeof")) return { result: { value: accept } };
      if (notReady-- > 0) throw new Error("Execution context was destroyed");
      return { result: { value: true } };
    },
    close: () => void closed++,
  });
  const factors = () => calls.map((c) => /setDefaultZoom\(([\d.]+), r\)/.exec(String(c[1]?.expression))?.[1]).filter(Boolean).map(Number);
  return { calls, open, factors, closed: () => closed };
}

test("applyZoom: zoom vero del browser da una scheda di sfondo, poi chiusa; mai l'emulazione dello schermo", async () => {
  const f = fakeBrowser({ notReady: 2 });
  await applyZoom(150, f.open);
  assert.deepEqual(f.calls[0], ["Target.createTarget", { url: SETTINGS_URL, background: true }]);
  assert.deepEqual(f.factors(), [1.5]);
  assert.deepEqual(f.calls.at(-1), ["Target.closeTarget", { targetId: "T" }]);
  assert.equal(f.closed(), 1);
  assert.equal(f.calls.some((c) => c[0].startsWith("Emulation.")), false);
});

test("applyZoom: 100 rimette lo zoom normale; un valore non ammesso vale 100", async () => {
  const f = fakeBrowser();
  await applyZoom(100, f.open);
  await applyZoom(137, f.open);
  assert.deepEqual(f.factors(), [1, 1]);
});

test("applyZoom: se Chrome rifiuta è un errore, e la scheda di servizio si chiude lo stesso", async () => {
  const f = fakeBrowser({ accept: false });
  await assert.rejects(applyZoom(200, f.open), /non ha accettato/);
  assert.equal(f.calls.at(-1)![0], "Target.closeTarget");
  assert.equal(f.closed(), 1);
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

test("pagina cambiata da sola (link, Indietro, riavvio): zoom del suo dominio, 100 sulla home, niente ripetizioni", () =>
  withOpener(async ({ opener, store, zooms, changes, ids, prefs }) => {
    await prefs.setSiteZoom("altro.example", 200);
    await opener.open(store.get(ids[0]!)!);
    assert.deepEqual(zooms, [150]);
    const n = changes.length;
    await opener.pageChanged(new URL("/pagina", store.get(ids[0]!)!.url).href);
    assert.deepEqual(zooms, [150], "stesso dominio: già a posto");
    await opener.pageChanged("https://www.altro.example/x");
    assert.deepEqual(zooms, [150, 200]);
    assert.equal(opener.currentZoom(), 200, "il telefono vede il livello del nuovo dominio");
    assert.equal(changes.length, n + 1);
    await opener.pageChanged("chrome://settings/appearance");
    assert.deepEqual(zooms, [150, 200], "le pagine interne di Chrome non contano");
    await opener.pageChanged(TV_URL);
    assert.deepEqual(zooms, [150, 200, 100]);
  }));

test("riavvio di Salotto o di Chrome: la scheda appena scoperta riceve sempre il suo zoom", () =>
  withOpener(async ({ opener, zooms }) => {
    await opener.pageChanged("https://sito.example/", true);
    await opener.pageChanged("https://sito.example/", true);
    await opener.pageChanged("https://sito.example/altra");
    assert.deepEqual(zooms, [150, 150]);
    // Più cambi in fila: vale solo l'ultima pagina.
    await Promise.all([opener.pageChanged(TV_URL), opener.pageChanged("https://sito.example/", true)]);
    assert.equal(zooms.at(-1), 150);
  }));

test("il sito rimanda subito a un altro dominio: vale lo zoom di quello vero", () =>
  withOpener(async ({ store, ids }) => {
    const zooms: number[] = [];
    const prefs = memoryZoomPrefs(150);
    await prefs.setSiteZoom("nuovo.example", 200);
    const o: Opener = new Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {} },
      async () => void (await o.pageChanged("https://nuovo.example/")), async (p) => void zooms.push(p), prefs);
    await o.open(store.get(ids[0]!)!);
    assert.deepEqual(zooms, [200]);
    assert.equal(o.currentZoom(), 200);
  }));
