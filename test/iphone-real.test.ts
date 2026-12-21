// Telecomando in WebKit (il motore di Safari) come su un iPhone, server vero e Chrome vero che fa da TV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { devices as phones, webkit, type Page } from "playwright-core";
import { findChrome, realChrome } from "./helpers.js";

const bin = findChrome();
const skip = !bin ? "nessun Chrome" : !existsSync(webkit.executablePath()) ? "manca WebKit: npx playwright-core install webkit" : false;

const freePort = () => new Promise<number>((res) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const p = (s.address() as AddressInfo).port;
    s.close(() => res(p));
  });
});
const until = async (what: string, f: () => Promise<unknown> | unknown, ms = 8000) => {
  const t = Date.now();
  while (!(await Promise.resolve(f()).catch(() => false))) {
    if (Date.now() - t > ms) throw new Error(`tempo scaduto: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

test("iPhone (WebKit): la pagina non è mai vuota, si collega, un tocco arriva alla TV, «Aa» si apre", { skip, timeout: 60_000 }, async (t) => {
  const port = await freePort();
  // Il sito che la TV apre: una pagina locale, nessuna richiesta fuori.
  const site = createServer((_q, r) => r.setHeader("Content-Type", "text/html").end("<title>sito</title><p>sito di prova"));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  const siteUrl = `http://localhost:${(site.address() as AddressInfo).port}/`;
  const tv = await realChrome(bin!, port, null);
  const dir = process.env.SALOTTO_DIR!;
  const mod = {
    ...(await import("../src/server.js")), ...(await import("../src/sites.js")), ...(await import("../src/settings.js")),
    ...(await import("../src/devices.js")), ...(await import("../src/tlds.js")), ...(await import("../src/opener.js")), ...(await import("../src/chrome.js")),
  };
  const store = new mod.SiteStore(join(dir, "sites.json"));
  await store.load();
  const settings = new mod.SettingsStore(join(dir, "settings.json"));
  await settings.load();
  const devices = new mod.DeviceStore(join(dir, "devices.json"), join(dir, "local.token"));
  await devices.load();
  let opened = 0;
  const opener = new mod.Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {} },
    async () => { opened++; await mod.navigate(siteUrl); }, async () => {}, settings, async () => siteUrl);
  const server = await mod.buildServer({ store, settings, devices, pairings: new mod.PairingSessions(), tlds: new mod.TldStore(join(dir, "tlds.txt"), async () => "COM\n"), opener, port, quit: async () => {}, iconDir: join(dir, "icons"), lan: () => null });
  const browser = await webkit.launch();
  try {
    const { token } = await devices.addPhone("iPhone di prova");
    const errors: string[] = [];
    // 127.0.0.1 e localhost per Salotto sono «questo PC»: il telefono arriva da un altro nome, che la prova inoltra al server.
    const phone = async (block: () => boolean = () => false): Promise<Page> => {
      const context = await browser.newContext({ ...phones["iPhone 15"] });
      await context.addInitScript((v) => localStorage.setItem("salotto.token", v), token);
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.route("http://salotto.test/**", (route) => {
        const path = route.request().url().slice("http://salotto.test".length);
        if (block() && /\.(js|css)$/.test(path)) return route.abort();
        return new Promise<void>((done, fail) => {
          request({ host: "127.0.0.1", port, path, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
            const parts: Buffer[] = [];
            res.on("data", (d: Buffer) => parts.push(d));
            // La CSP nomina l'host vero: per il nome di prova si lascia fuori.
            const { "content-security-policy": _csp, ...headers } = res.headers;
            res.on("end", () => route.fulfill({ status: res.statusCode!, headers: headers as Record<string, string>, body: Buffer.concat(parts) }).then(done, fail));
          }).on("error", fail).end();
        });
      });
      await page.routeWebSocket("ws://salotto.test/ws", (ws) => {
        const up = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        const early: string[] = [];
        up.onopen = () => early.splice(0).forEach((m) => up.send(m));
        up.onmessage = (e) => ws.send(String(e.data));
        up.onclose = () => void ws.close().catch(() => {});
        ws.onMessage((m) => (up.readyState === WebSocket.OPEN ? up.send(String(m)) : void early.push(String(m))));
        ws.onClose(() => up.close());
      });
      return page;
    };

    await t.test("si collega; un tocco apre il sito sulla TV; compare «Aa» e apre il foglio", async () => {
      await mod.goHome();
      await until("home della TV con i siti", () => tv.ev(`location.pathname === "/tv" && !!document.querySelector(".tile")`));
      const page = await phone();
      await page.goto("http://salotto.test/");
      await page.locator(".dot.on").waitFor();
      assert.match(await page.locator("#app").innerText(), /Indietro\s+Home/);
      assert.equal(await page.locator(".boot").count(), 0);
      assert.equal(await page.locator(".aa").isVisible(), false, "sulla home «Aa» non c'è");
      // Collegato il telefono, il QR aperto da solo sulla TV si richiude; poi si parte dal primo sito.
      await until("il QR si richiude", () => tv.ev(`document.getElementById("modal").hidden`));
      await tv.ev(`document.querySelector(".tile").focus()`);
      await page.locator(".surf").tap();
      await until("il tocco apre il sito sulla TV", () => tv.ev(`document.title === "sito"`));
      assert.equal(opened, 1);
      await page.locator(".aa").tap();
      assert.equal(await page.locator(".zoom-sheet .level").innerText(), "150%");
      await page.locator(".zoom-sheet [aria-label=Ingrandisci]").tap();
      await page.locator(".zoom-sheet .level", { hasText: "175%" }).waitFor();
      assert.deepEqual(errors, []);
      await page.context().close();
    });

    await t.test("stile e script non arrivano (Salotto si chiude mentre la pagina carica): mai bianca, e «Riprova» la riporta su", async () => {
      let down = true;
      const page = await phone(() => down);
      await page.goto("http://salotto.test/");
      await page.getByText("Salotto non risponde").waitFor({ timeout: 4000 });
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), "rgb(11, 11, 13)");
      down = false;
      await page.getByRole("link", { name: "Riprova" }).tap();
      await page.locator(".dot.on").waitFor();
      assert.equal(await page.locator(".boot").count(), 0);
      await page.context().close();
    });

    await t.test("dopo un aggiornamento niente copie vecchie: pagine mai conservate, script e stile riconvalidati", async () => {
      const cache = async (p: string) => (await fetch(`http://127.0.0.1:${port}${p}`)).headers.get("cache-control");
      for (const p of ["/", "/app", "/tv"]) assert.equal(await cache(p), "no-store", p);
      for (const p of ["/app/app.css", "/app/js/main.js", "/app/js/zoomsheet.js", "/app/screens/remote.js", "/shared/session.js"]) assert.equal(await cache(p), "no-cache", p);
    });
  } finally {
    await browser.close();
    await server.close();
    site.closeAllConnections();
    site.close();
    await tv.stop();
  }
});
