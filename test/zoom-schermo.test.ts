// Zoom sullo SCHERMO VERO: finestra a schermo intero lanciata come fa Salotto, profilo temporaneo. Serve perché in
// headless (e nelle misure lette dalla pagina) uno zoom che rimpicciolisce il riquadro della pagina sembra giusto.
// Si controllano la larghezza vera del riquadro e, dove c'è Xwayland/X11 con ImageMagick, i pixel della finestra.
// Parte solo con SALOTTO_SCHERMO=1 (apre una finestra a schermo intero); saltata se non c'è uno schermo. Con SALOTTO_SCATTI=<cartella> salva le immagini.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome, realChrome } from "./helpers.js";

const bin = findChrome();
const has = (cmd: string) => {
  try { execFileSync("which", [cmd], { stdio: "ignore" }); return true; } catch { return false; }
};
const pixels = !!process.env.DISPLAY && has("xwininfo") && has("import");
const skip =
  process.platform !== "linux" ? "solo su Linux"
  : process.env.SALOTTO_SCHERMO !== "1" ? "si attiva con SALOTTO_SCHERMO=1: apre un Chrome di prova a schermo intero"
  : !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? "nessuno schermo (DISPLAY e WAYLAND_DISPLAY assenti): lo zoom sulla finestra vera NON è stato provato"
  : !bin ? "nessun Chrome/Chromium trovato"
  : false;

const MARK = 40; // lato dei quadrati agli angoli, in pixel CSS
const page = (title: string) => `<!doctype html><meta charset="utf-8"><title>${title}</title><style>
body{margin:0;background:#123;overflow:hidden}
.g{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:60px 10px}
.c{height:100px;background:#48a}
i{position:fixed;width:${MARK}px;height:${MARK}px;background:#f00}
</style><div class="g">${'<div class="c">Scheda</div>'.repeat(12)}</div>
<i style="left:0;top:0"></i><i style="right:0;top:0"></i><i style="left:0;bottom:0"></i><i style="right:0;bottom:0"></i>`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise<number>((res) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });

test("zoom sullo schermo vero: a 100, 150 e 200 la pagina riempie la finestra e si ridispone; regge link, finestra ridotta e riavvio", { skip, timeout: 90_000 }, async (t) => {
  if (!pixels) t.diagnostic("xwininfo/import o DISPLAY assenti: controllo solo le misure, non i pixel");
  const title = `Prova zoom Salotto ${process.pid}`;
  const port = await freePort();
  const real = await realChrome(bin!, port, (_req, res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sessione=abc; Path=/; HttpOnly" }).end(page(title)), { args: pixels ? ["--ozone-platform=x11"] : [] });
  const dir = await mkdtemp(join(tmpdir(), "salotto-schermo-"));
  let stopOverlay = () => {};
  try {
    const { Opener } = await import("../src/opener.js");
    const { SiteStore } = await import("../src/sites.js");
    const { SettingsStore } = await import("../src/settings.js");
    const { startOverlay } = await import("../src/overlay.js");
    const { isManagedTab } = await import("../src/chrome.js");
    const store = new SiteStore(join(dir, "sites.json"));
    await store.load();
    const settings = new SettingsStore(join(dir, "settings.json"));
    await settings.load();
    const site = await store.add({ name: "Prova", url: `http://localhost:${port}/sito` });
    const deps = { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] };
    const newOpener = () => new Opener(store, deps, { notice() {} }, (u) => real.open(new URL(u).pathname, new URL(u).hostname), undefined, settings);
    const follow = (o: InstanceType<typeof Opener>) => startOverlay(() => {}, (id, url, fresh) => { if (isManagedTab(id)) void o.pageChanged(url, fresh); });

    const read = async () => {
      const p = await real.ev<{ w: number; out: number; dpr: number; over: boolean; mark: unknown }>(`({ w: innerWidth, out: outerWidth, dpr: devicePixelRatio, over: document.documentElement.scrollWidth > innerWidth, mark: window.__segno ?? null })`);
      const m = (await real.cdp("Page.getLayoutMetrics")) as { layoutViewport: { clientWidth: number } };
      return { ...p, box: m.layoutViewport.clientWidth };
    };
    /** Aspetta il fattore di zoom voluto. */
    const until = async (dpr: number) => {
      for (let i = 0; i < 100 && Math.abs((await read()).dpr - dpr) > 0.01; i++) await sleep(50);
    };
    const windowX = () => {
      const id = new RegExp(`(0x[0-9a-f]+) "${title}`).exec(execFileSync("xwininfo", ["-root", "-tree"], { encoding: "utf8" }))?.[1];
      assert.ok(id, "finestra di prova non trovata");
      return id;
    };
    /** Lato dei quattro quadrati rossi negli angoli della finestra vera. */
    const corners = () => {
      const id = windowX();
      const ppm = execFileSync("import", ["-window", id, "-depth", "8", "ppm:-"], { maxBuffer: 1 << 28 });
      const head = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 40).toString("latin1"))!;
      const [w, h, off] = [Number(head[1]), Number(head[2]), head[0].length];
      const red = (x: number, y: number) => { const i = off + (y * w + x) * 3; return ppm[i]! > 230 && ppm[i + 1]! < 40 && ppm[i + 2]! < 40; };
      const run = (x: number, y: number, dx: number) => { let n = 0; while (n < w && red(x + n * dx, y)) n++; return n; };
      return [run(0, 2, 1), run(w - 1, 2, -1), run(0, h - 3, 1), run(w - 1, h - 3, -1)];
    };
    const check = async (label: string, percent: number, base: { w: number; dpr: number }, screenPixels = true, box = true) => {
      await until((base.dpr * percent) / 100);
      const r = await read();
      const why = `${label}: ${JSON.stringify(r)}`;
      assert.ok(Math.abs(r.dpr / base.dpr - percent / 100) < 0.01, why);
      assert.ok(Math.abs(r.w - base.w / (percent / 100)) <= 2, `il sito vede una finestra più stretta. ${why}`);
      assert.equal(r.over, false, `niente scorrimento orizzontale. ${why}`);
      if (box) assert.ok(Math.abs(r.box - base.w * base.dpr) <= 2, `il riquadro della pagina occupa tutta la finestra. ${why}`);
      if (pixels && screenPixels) {
        const side = (MARK * base.dpr * percent) / 100;
        let got: number[] = [];
        for (let i = 0; i < 20; i++) { // il disegno arriva poco dopo le misure
          await sleep(150);
          got = corners();
          if (got.every((n) => Math.abs(n - side) <= 2)) break;
        }
        assert.ok(got.every((n) => Math.abs(n - side) <= 2), `quadrati di ${side} px ai quattro angoli della finestra, visti ${got.join(", ")}. ${why}`);
        if (process.env.SALOTTO_SCATTI) execFileSync("import", ["-window", windowX(), join(process.env.SALOTTO_SCATTI, `zoom-${label.replaceAll(" ", "-")}.png`)]);
      }
      return r;
    };

    await settings.setStartZoom(100);
    let opener = newOpener();
    stopOverlay = follow(opener);
    await real.open("/sito", "localhost");
    await sleep(1000);
    const base = await read();
    assert.ok(base.out - base.w <= 2, `a schermo intero: ${JSON.stringify(base)}`);
    await check("100", 100, base);

    await settings.setStartZoom(150);
    assert.equal((await opener.open(site)).ok, true);
    await real.ev(`window.__segno = 42; localStorage.setItem("login", "ok"); true`);
    await check("150", 150, base);
    await opener.adjustZoom(1);
    await opener.adjustZoom(1);
    const z = await check("200", 200, base);
    assert.equal(z.mark, 42, "la pagina non è stata ricaricata");
    assert.equal(await real.ev(`localStorage.getItem("login")`), "ok");
    const { cookies } = (await real.cdp("Network.getCookies", { urls: [site.url] })) as { cookies: Array<{ name: string }> };
    assert.ok(cookies.some((c) => c.name === "sessione"));

    // Altra pagina dello stesso dominio; poi un altro dominio (zoom di partenza) e ritorno: tutto da solo.
    await real.open("/altra", "localhost");
    await check("stesso dominio", 200, base, false);
    await real.open("/x", "127.0.0.1");
    await check("altro dominio", 150, base, false);
    await real.open("/sito", "localhost");
    await check("ritorno", 200, base);

    // Riavvio di Salotto con la pagina aperta: Chrome ha uno zoom sbagliato, il nuovo avvio lo rimette.
    stopOverlay();
    const { applyZoom, openBrowserLink, resetZoom } = await import("../src/zoom.js");
    await applyZoom(100);
    await until(base.dpr);
    opener = newOpener();
    stopOverlay = follow(opener);
    await check("dopo il riavvio", 200, base);

    // Ripiego: si finge che chrome://settings non accetti più lo zoom. La pagina deve riempire comunque la finestra.
    stopOverlay();
    const broken = async () => {
      const l = await openBrowserLink();
      return { ...l, send: (m: string, p?: Record<string, unknown>, s?: string) => (String(p?.expression).includes("setDefaultZoom(") ? Promise.resolve({ result: { value: false } }) : l.send(m, p, s)) };
    };
    for (const p of [150, 100]) {
      assert.equal(await applyZoom(p, broken), "emulazione");
      await check(`ripiego ${p}`, p, base, true, false);
    }
    assert.equal(await applyZoom(150, broken), "emulazione");
    await real.open("/altra", "localhost");
    await check("ripiego dopo un link", 150, base, true, false);
    const win = (await real.cdp("Browser.getWindowForTarget")) as { windowId: number };
    await real.cdp("Browser.setWindowBounds", { windowId: win.windowId, bounds: { windowState: "normal" } });
    await sleep(300);
    await real.cdp("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 1400, height: 900 } });
    await sleep(3000); // il controllo della finestra gira ogni 2 s
    await real.cdp("Browser.setWindowBounds", { windowId: win.windowId, bounds: { windowState: "fullscreen" } });
    await sleep(3000);
    await check("ripiego dopo due cambi di finestra", 150, base, true, false);
    resetZoom();
    assert.equal(await applyZoom(200), "chrome", "tornato lo zoom di Chrome, il ripiego non serve più");
    await check("fine del ripiego", 200, base);
    stopOverlay = follow(opener);

    // Finestra ridotta: la pagina la segue senza richiamare nulla.
    const { windowId } = (await real.cdp("Browser.getWindowForTarget")) as { windowId: number };
    await real.cdp("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await sleep(300);
    await real.cdp("Browser.setWindowBounds", { windowId, bounds: { width: 1200, height: 800 } });
    await sleep(800);
    const small = await read();
    assert.ok(small.w < base.w / 2 && Math.abs(small.dpr / base.dpr - 2) < 0.01, JSON.stringify(small));
    assert.ok(Math.abs(small.box - small.w * small.dpr) <= 3, `il riquadro segue la finestra: ${JSON.stringify(small)}`);

    const { targetInfos } = (await real.cdp("Target.getTargets")) as { targetInfos: Array<{ type: string; url: string }> };
    assert.equal(targetInfos.filter((x) => x.type === "page").length, 1, "nessuna scheda di servizio rimasta aperta");
  } finally {
    stopOverlay();
    await real.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
