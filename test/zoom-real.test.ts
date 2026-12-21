// Zoom con un Chrome vero ma headless (la finestra vera è in zoom-schermo.test.ts) su una pagina locale adattiva: a zoom alto la pagina si ridispone
// (media query, colonne), non si ingrandisce soltanto; cookie, localStorage e pagina restano quelli di prima.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { findChrome, realChrome } from "./helpers.js";

const bin = findChrome();

const freePort = () =>
  new Promise<number>((res) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });

const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width">
<style>
  body { margin: 0; font: 16px sans-serif; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; padding: 8px; }
  @media (max-width: 1000px) { .grid { grid-template-columns: repeat(2, 1fr); } }
  @media (max-width: 700px) { .grid { grid-template-columns: 1fr; } }
  .card { height: 60px; background: #ccc; }
</style></head><body>
<div class="grid">${'<div class="card">Scheda</div>'.repeat(8)}</div>
<a id="altro" href="/altro">altro</a>
</body></html>`;

test("zoom reale: la pagina si ridispone, la sessione resta, il livello si ricorda per dominio", { skip: !bin && "Chrome non trovato", timeout: 90_000 }, async () => {
  const port = await freePort();
  const real = await realChrome(bin!, port, (req, res) => {
    if (req.url?.startsWith("/sito") || req.url === "/altro") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sessione=abc; Path=/; HttpOnly" });
      return res.end(PAGE);
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>home</title>");
  });
  const dir = await mkdtemp(join(tmpdir(), "salotto-zoomreal-"));
  try {
    const { Opener } = await import("../src/opener.js");
    const { SiteStore } = await import("../src/sites.js");
    const { SettingsStore } = await import("../src/settings.js");
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const settings = new SettingsStore(join(dir, "settings.json"));
    await settings.load();
    const site = await store.add({ name: "Prova", url: `http://localhost:${port}/sito` });
    const deps = { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] };
    const opener = new Opener(store, deps, { notice() {} }, async (u) => {
      await real.open(new URL(u).pathname, new URL(u).hostname);
    }, undefined, settings);

    const layout = () =>
      real.ev<{ w: number; cols: number; dpr: number; overflow: boolean; mark: unknown; ls: string | null; cookie: boolean }>(`(() => ({
        w: innerWidth,
        cols: getComputedStyle(document.querySelector(".grid")).gridTemplateColumns.split(" ").length,
        dpr: devicePixelRatio,
        overflow: document.documentElement.scrollWidth > innerWidth,
        mark: window.__segno ?? null,
        ls: localStorage.getItem("login"),
        cookie: document.cookie.includes("visto=1"),
      }))()`);

    // Finestra di 1280 px (headless può partire più piccola di --window-size): al 100% quattro colonne.
    const win = (await real.cdp("Browser.getWindowForTarget")) as { windowId: number };
    await real.cdp("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 1280, height: 800 } });
    await real.open("/sito", "localhost");
    const base = await layout();
    assert.equal(base.cols, 4, JSON.stringify(base));

    // Apertura dalla home: livello di partenza 150.
    const r = await opener.open(site);
    assert.equal(r.ok, true);
    assert.equal(opener.currentZoom(), 150);
    // "Login": cookie (anche HttpOnly dal server), localStorage e un segno nella pagina viva.
    await real.ev(`document.cookie = "visto=1; path=/"; localStorage.setItem("login", "ok"); window.__segno = 42; true`);
    let z = await layout();
    assert.equal(z.cols, 2, `al 150% la finestra logica è più stretta e la media query cambia: ${JSON.stringify(z)}`);
    assert.ok(Math.abs(z.w - base.w / 1.5) <= 2, JSON.stringify(z));
    assert.ok(Math.abs(z.dpr / base.dpr - 1.5) < 0.01, "i pixel si ingrandiscono dello stesso fattore");
    assert.equal(z.overflow, false, "niente scorrimento orizzontale");

    // + due volte: 200%, una colonna; stessa pagina (niente ricarica), stessa sessione.
    assert.equal(await opener.adjustZoom(1), 175);
    assert.equal(await opener.adjustZoom(1), 200);
    z = await layout();
    assert.equal(z.cols, 1, JSON.stringify(z));
    assert.equal(z.overflow, false);
    assert.equal(z.mark, 42, "la pagina non è stata ricaricata");
    assert.equal(z.ls, "ok");
    assert.equal(z.cookie, true);
    const cookies = (await real.cdp("Network.getCookies", { urls: [`http://localhost:${port}/sito`] })) as { cookies: Array<{ name: string }> };
    assert.ok(cookies.cookies.some((c) => c.name === "sessione"), "il cookie HttpOnly della sessione resta");
    assert.equal(settings.zoomFor("localhost"), 200);

    // Si ricorda dopo un riavvio di Salotto (nuove istanze che rileggono il file).
    const again = new SettingsStore(join(dir, "settings.json"));
    await again.load();
    assert.equal(again.zoomFor("localhost"), 200);

    // Un link verso un altro dominio (127.0.0.1): + e − valgono per lui, il primo non cambia.
    await real.open("/altro", "127.0.0.1");
    assert.equal(await opener.adjustZoom(-1), 125);
    assert.equal(settings.zoomFor("127.0.0.1"), 125);
    assert.equal(settings.zoomFor("localhost"), 200);
    z = await layout();
    assert.ok(Math.abs(z.w - base.w / 1.25) <= 2 && Math.abs(z.dpr / base.dpr - 1.25) < 0.01, JSON.stringify(z));

    // Home: torna al 100%.
    opener.leaveSite();
    await new Promise((r) => setTimeout(r, 300));
    z = await layout();
    assert.equal(z.cols, 4, JSON.stringify(z));
    assert.equal(z.dpr, base.dpr);
  } finally {
    await real.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
