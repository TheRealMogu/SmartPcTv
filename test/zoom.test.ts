import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyZoom, normalizeZoom, resetZoom, SETTINGS_URL, stepZoom, ZOOMS, type BrowserLink } from "../src/zoom.js";
import { memoryZoomPrefs, Opener, type ZoomPrefs } from "../src/opener.js";
import { hudExpression } from "../src/zoomhud.js";
import { zoomKey } from "../src/zoomlevels.js";
import { TV_URL } from "../src/config.js";
import { SiteStore } from "../src/sites.js";

test("livelli di zoom: solo quelli offerti, il resto vale 100", () => {
  assert.deepEqual([...ZOOMS], [90, 100, 110, 125, 150, 175, 200]);
  assert.equal(normalizeZoom(150), 150);
  for (const bad of [0, 115, 250, -1, "150", null, undefined, NaN]) assert.equal(normalizeZoom(bad), 100);
});

test("stepZoom sale e scende di un livello e si ferma ai limiti", () => {
  assert.equal(stepZoom(100, 1), 110);
  assert.equal(stepZoom(175, 1), 200);
  assert.equal(stepZoom(200, 1), 200);
  assert.equal(stepZoom(90, -1), 90);
  assert.equal(stepZoom(150, -1), 125);
  assert.equal(stepZoom(999, 1), 110); // valore sconosciuto = 100
});

/**
 * Un browser finto con una pagina in una finestra da 1920. `notReady`: letture a vuoto della pagina delle impostazioni;
 * `accept`: Chrome accetta lo zoom; `obeys`: la pagina lo segue davvero (altrimenti resta a `stuck`).
 */
function fakeBrowser({ notReady = 0, accept = true as unknown, obeys = true, stuck = 1 } = {}) {
  resetZoom();
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  let links = 0;
  let zoom = stuck;
  const open = async (): Promise<BrowserLink> => {
    links++;
    return {
      send: async (m, p) => {
        calls.push([m, p]);
        const ex = String(p?.expression);
        if (m === "Target.createTarget") return { targetId: "T" };
        if (m === "Target.getTargets") return { targetInfos: [{ targetId: "T", type: "page", url: SETTINGS_URL }, { targetId: "P", type: "page", url: "https://sito.example/" }] };
        if (m === "Target.attachToTarget") return { sessionId: p!.targetId };
        if (m === "Browser.getWindowForTarget") return { bounds: { width: 1920, height: 1080 } };
        if (m === "Page.getLayoutMetrics") return { cssLayoutViewport: { clientWidth: 1920 / zoom - 15 / zoom } }; // con la barra di scorrimento
        if (m !== "Runtime.evaluate") return {};
        if (ex.includes("innerWidth")) return { result: { value: { w: 1920 / zoom, h: 1080 / zoom, dpr: zoom } } };
        if (ex.startsWith("typeof")) {
          if (notReady-- > 0) throw new Error("Execution context was destroyed");
          return { result: { value: true } };
        }
        if (accept === true && obeys) zoom = Number(/setDefaultZoom\(([\d.]+), r\)/.exec(ex)![1]);
        return { result: { value: accept } };
      },
      close: () => void links--,
    };
  };
  const factors = () => calls.map((c) => /setDefaultZoom\(([\d.]+), r\)/.exec(String(c[1]?.expression))?.[1]).filter(Boolean).map(Number);
  const emulated = () => calls.filter((c) => c[0] === "Emulation.setDeviceMetricsOverride").map((c) => c[1]!);
  return { calls, open, factors, emulated, links: () => links };
}

test("applyZoom: zoom vero del browser da una scheda di sfondo poi chiusa, verificato sulla pagina; niente emulazione", async () => {
  const f = fakeBrowser({ notReady: 2 });
  assert.equal(await applyZoom(150, f.open), "chrome");
  assert.deepEqual(f.calls[0], ["Target.createTarget", { url: SETTINGS_URL, background: true }]);
  assert.deepEqual(f.factors(), [1.5]);
  assert.ok(f.calls.some((c) => c[0] === "Target.closeTarget" && c[1]!.targetId === "T"));
  assert.ok(f.calls.some((c) => c[0] === "Page.getLayoutMetrics"), "misura la pagina");
  assert.equal(f.emulated().length, 0);
  assert.equal(f.links(), 0);
});

test("applyZoom: 100 rimette lo zoom normale; un valore non ammesso vale 100", async () => {
  const f = fakeBrowser();
  await applyZoom(100, f.open);
  await applyZoom(137, f.open);
  assert.deepEqual(f.factors(), [1, 1]);
});

test("applyZoom: Chrome rifiuta -> ripiego che riempie la finestra, senza ritentare ogni volta; 100 lo toglie", async () => {
  const f = fakeBrowser({ accept: false });
  try {
    assert.equal(await applyZoom(150, f.open), "emulazione");
    assert.deepEqual(f.emulated(), [{ width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false, scale: 1.5, dontSetVisibleSize: true }]);
    assert.ok(f.calls.some((c) => c[0] === "Target.closeTarget"), "scheda di servizio chiusa anche dopo l'errore");
    assert.equal(f.links(), 1, "l'emulazione vive con il suo collegamento");
    assert.equal(await applyZoom(200, f.open), "emulazione");
    assert.equal(f.factors().length, 1, "chrome://settings non si ritenta subito");
    assert.equal(f.links(), 1, "una sola emulazione alla volta");
    assert.equal(await applyZoom(100, f.open), "chrome", "la pagina è già a 100: basta togliere l'emulazione");
    assert.equal(f.links(), 0);
  } finally { resetZoom(); }
});

test("applyZoom: Chrome dice sì ma la pagina non cambia -> la misura se ne accorge e parte il ripiego, tenendo conto dello zoom che c'è", async () => {
  const f = fakeBrowser({ obeys: false, stuck: 2 });
  try {
    assert.equal(await applyZoom(150, f.open), "emulazione");
    const e = f.emulated()[0]!;
    assert.equal(e.scale, 0.75);
    assert.equal(e.deviceScaleFactor, 0.75);
    assert.equal(Number(e.width) * 0.75, 1920, "riempie la larghezza");
  } finally { resetZoom(); }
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

test("controllo all'avvio: una volta sola sulla home, prova e ritorno a 100", () =>
  withOpener(async ({ store }) => {
    const zooms: number[] = [];
    const o = new Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {} },
      async () => {}, async (p) => { zooms.push(p); return "chrome"; }, memoryZoomPrefs(150), async () => null, true);
    await o.pageChanged(TV_URL, true);
    assert.deepEqual(zooms.slice(0, 2), [150, 100]);
    assert.equal(zooms.at(-1), 100);
    const n = zooms.length;
    await o.pageChanged(TV_URL);
    assert.equal(zooms.length, n);
  }));

test("opener: il predefinito toglie il livello del dominio; ogni cambio dal telefono si annuncia alla TV", () =>
  withOpener(async ({ store, ids, prefs }) => {
    const shown: number[] = [];
    const url = store.get(ids[0]!)!.url;
    const o = new Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {}, zoomed: (p) => void shown.push(p) },
      async () => {}, async () => {}, prefs, async () => url);
    assert.equal(await o.adjustZoom("reset"), null, "sulla home non c'è nulla");
    await o.open(store.get(ids[0]!)!);
    assert.deepEqual(shown, [], "l'apertura non si annuncia");
    await o.adjustZoom(1);
    // Chiuso e riaperto: il livello resta.
    o.leaveSite();
    await o.open(store.get(ids[0]!)!);
    assert.equal(o.currentZoom(), 175);
    assert.equal(await o.adjustZoom("reset"), 150);
    assert.deepEqual(shown, [175, 150]);
  }));

test("avviso dello zoom sulla TV: nell'espressione entra solo un numero", () => {
  assert.match(hudExpression(125), /"Zoom 125%"/);
  assert.match(hudExpression('1"; alert(1)//' as unknown as number), /"Zoom NaN%"/);
});
