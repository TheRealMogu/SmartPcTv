// Zoom per dominio: chiave, salvataggio, riavvio, azzeramento, migrazione dalla scheda del sito.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateSiteZooms, normalizeZoomSettings, SettingsStore } from "../src/settings.js";
import { SiteStore } from "../src/sites.js";
import { START_ZOOM, zoomKey } from "../src/zoomlevels.js";

async function withDir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "salotto-zoom-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("chiave: dominio in minuscolo senza www.; niente pagine non web", () => {
  assert.equal(zoomKey("https://WWW.Esempio.example/a?b=1"), "esempio.example");
  assert.equal(zoomKey("http://sub.esempio.example:8080/"), "sub.esempio.example");
  assert.equal(zoomKey("http://127.0.0.1:5000/x"), "127.0.0.1");
  for (const bad of ["chrome://settings", "file:///etc/passwd", "data:text/html,x", "about:blank", "", null, undefined, "non un indirizzo"]) assert.equal(zoomKey(bad), null, String(bad));
});

test("partenza 150 per tutti; il livello per dominio si ricorda dopo un riavvio", () =>
  withDir(async (dir) => {
    const file = join(dir, "settings.json");
    const a = new SettingsStore(file);
    await a.load();
    assert.equal(START_ZOOM, 150);
    assert.equal(a.zoomFor("esempio.example"), 150);
    assert.equal(a.zoomFor(null), 150);
    await a.setSiteZoom("esempio.example", 200);
    await a.setSiteZoom("altro.example", 125);
    await a.setSiteZoom("uguale.example", 150); // uguale alla partenza: nessun valore proprio
    const b = new SettingsStore(file);
    await b.load();
    assert.equal(b.zoomFor("esempio.example"), 200);
    assert.equal(b.zoomFor("altro.example"), 125);
    assert.deepEqual(Object.keys(b.get().zoom.sites).sort(), ["altro.example", "esempio.example"]);
    // Cambia la partenza: i domini con uno zoom proprio restano, gli altri seguono.
    await b.setStartZoom(125);
    assert.equal(b.zoomFor("nuovo.example"), 125);
    assert.equal(b.zoomFor("esempio.example"), 200);
    assert.equal(b.get().zoom.sites["altro.example"], undefined, "ora coincide con la partenza");
    await b.resetSiteZooms();
    const c = new SettingsStore(file);
    await c.load();
    assert.equal(c.zoomFor("esempio.example"), 125);
    assert.deepEqual(c.get().zoom, { start: 125, sites: {} });
    // Le altre impostazioni non si toccano.
    assert.equal(c.get().sensitivity, 5);
  }));

test("valori letti dal file: solo livelli ammessi e chiavi di dominio; niente prototipi", () => {
  const raw = JSON.parse('{"start":133,"sites":{"ok.example":175,"__proto__":200,"Maiuscolo.example":150,"x.example":999,"y.example":"150","z.example":150}}');
  const z = normalizeZoomSettings(raw);
  assert.equal(z.start, 150);
  assert.deepEqual(z.sites, { "ok.example": 175 });
  assert.equal(Object.getPrototypeOf(z.sites), Object.prototype);
  assert.deepEqual(normalizeZoomSettings(null), { start: 150, sites: {} });
  assert.deepEqual(normalizeZoomSettings({ sites: [1, 2] }), { start: 150, sites: {} });
});

test("impostazioni salvate da una versione precedente (senza zoom): partenza 150", () =>
  withDir(async (dir) => {
    const file = join(dir, "settings.json");
    await writeFile(file, JSON.stringify({ sensitivity: 7 }));
    const s = new SettingsStore(file);
    await s.load();
    assert.equal(s.get().sensitivity, 7);
    assert.deepEqual(s.get().zoom, { start: 150, sites: {} });
  }));

test("migrazione: lo zoom della scheda del sito passa al suo dominio, una volta sola", () =>
  withDir(async (dir) => {
    const sites = new SiteStore(join(dir, "sites.json"));
    await sites.load();
    const [a, b] = sites.list();
    await sites.update(a!.id, { zoom: 200 });
    await sites.update(b!.id, { zoom: 125 });
    const settings = new SettingsStore(join(dir, "settings.json"));
    await settings.load();
    await settings.setSiteZoom(zoomKey(b!.url)!, 175); // il dominio ha già un suo livello: vince quello
    assert.equal(await migrateSiteZooms(sites, settings, zoomKey), 2);
    assert.equal(settings.zoomFor(zoomKey(a!.url)), 200);
    assert.equal(settings.zoomFor(zoomKey(b!.url)), 175);
    const again = new SiteStore(join(dir, "sites.json"));
    await again.load();
    assert.ok(again.list().every((s) => s.zoom === undefined), "tolto dalle schede");
    assert.ok(!(await readFile(join(dir, "sites.json"), "utf8")).includes('"zoom"'));
    await settings.resetSiteZooms();
    assert.equal(await migrateSiteZooms(again, settings, zoomKey), 0, "Azzera non viene disfatto al riavvio");
    assert.equal(settings.zoomFor(zoomKey(a!.url)), 150);
  }));
