// Il telecomando del telefono in un Chrome VERO con tocchi emulati. Il server è finto: registra i messaggi e non
// muove nessun mouse. L'interruttore di iOS non esiste in Chrome: lo si finge per contare i colpetti.
// Saltata se non c'è un Chrome/Chromium.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { WebSocketServer, type WebSocket } from "ws";
import { findChrome, realChrome } from "./helpers.js";

const bin = findChrome();
const TYPES: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", png: "image/png", webmanifest: "application/json" };

test("telecomando su Chrome vero con tocchi", { skip: bin ? false : "nessun Chrome/Chromium trovato" }, async (t) => {
  const chrome = await realChrome(bin!, 3995, async (req, res) => {
    const path = new URL(req.url!, "http://x").pathname;
    const file = path === "/telefono" ? "/app/index.html" : path;
    try {
      const body = await readFile(new URL(`../public${file}`, import.meta.url));
      res.setHeader("content-type", TYPES[file.split(".").at(-1)!] ?? "application/octet-stream").end(body);
    } catch {
      res.writeHead(path === "/tv" ? 200 : 404).end();
    }
  });
  const { cdp, ev } = chrome;
  const got: any[] = [];
  let edge = false;
  let client: WebSocket | undefined;
  const wss = new WebSocketServer({ server: chrome.http });
  wss.on("connection", (ws) => {
    client = ws;
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === "auth") return ws.send(JSON.stringify({ type: "state", sites: [], settings: { sensitivity: 5 }, screenWidth: 1920, pairedPhones: 1 }));
      got.push(m);
      if (m.type === "zoom") ws.send(JSON.stringify({ type: "result", cmd: "zoom", ok: true, percent: m.reset ? 150 : m.dir > 0 ? 175 : 125 }));
      if (m.type === "volume") ws.send(JSON.stringify({ type: "result", cmd: "volume", ok: true, percent: 50 }));
      if (m.type === "nav" && m.action === "dir" && edge) ws.send(JSON.stringify({ type: "result", cmd: "nav", ok: true, edge: true }));
    });
  });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const take = async () => (await wait(150), got.splice(0));
  const ticks = async () => (await wait(150), ev<number>("(() => { const n = window.colpi; window.colpi = 0; return n; })()"));
  type P = [number, number];
  const touch = (type: string, ...pts: P[]) => cdp("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (a: P, b: P, steps = 6) => {
    await touch("touchStart", a);
    for (let i = 1; i <= steps; i++) await touch("touchMove", [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps]);
    await touch("touchEnd");
  };
  const tapOn = async (label: string) => {
    const [x, y] = await ev<P>(`(() => { const r = document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await touch("touchStart", [x, y]);
    await touch("touchEnd");
  };
  try {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp("Page.enable");
    // Come un telefono già abbinato (da questo indirizzo l'app partirebbe dalle impostazioni del PC: si apre a mano il telecomando).
    await cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage.setItem("salotto.token", "prova"); window.colpi = 0; window.errori = []; addEventListener("error", (e) => errori.push(e.message));
        Object.defineProperty(HTMLInputElement.prototype, "switch", { configurable: true, value: true });
        addEventListener("change", (e) => { if (e.target.hasAttribute("switch")) window.colpi++; }, true);`,
    });
    await chrome.open("/telefono");
    await ev(`import("/app/js/router.js").then((r) => r.reset("remote"))`);
    for (let i = 0; i < 60 && !client; i++) await wait(50);
    await wait(200);
    got.length = 0;

    await t.test("schermata: solo stato, superficie e sette tasti; «Aa» solo con un sito aperto", async () => {
      assert.deepEqual(await ev(`[...document.querySelectorAll(".remote button")].map((b) => b.getAttribute("aria-label"))`), ["Impostazioni", "Zoom del sito", "Indietro", "Home", "Play/Pausa", "Tastiera", "Mouse", "Volume giù", "Volume su"]);
      assert.equal(await ev(`document.querySelectorAll(".quick, .seg, .dpad, .rtoast, .rpanel, .zoom").length`), 0);
      assert.equal(await ev(`document.querySelector(".aa").checkVisibility()`), false, "sulla home «Aa» non c'è");
      assert.ok(await ev(`document.querySelector(".surf").getBoundingClientRect().height > 400`));
      assert.equal(await ev("document.documentElement.scrollWidth <= innerWidth"), true);
    });

    await t.test("scorrimento = una freccia e un colpetto; tocco = OK e un colpetto", async () => {
      await swipe([200, 300], [300, 310]);
      assert.deepEqual(await take(), [{ type: "nav", action: "dir", dir: "right" }]);
      assert.equal(await ticks(), 1);
      await swipe([200, 400], [205, 250]);
      assert.deepEqual(await take(), [{ type: "nav", action: "dir", dir: "up" }]);
      assert.equal(await ticks(), 1);
      await swipe([200, 300], [203, 302], 1);
      assert.deepEqual(await take(), [{ type: "nav", action: "ok" }]);
      assert.equal(await ticks(), 1);
      await swipe([200, 300], [220, 300]);
      assert.deepEqual(await take(), [], "20 px: niente");
      assert.equal(await ticks(), 0);
    });

    await t.test("al bordo (lo dice il server): due colpetti", async () => {
      edge = true;
      await swipe([200, 300], [100, 300]);
      assert.equal((await take()).length, 1);
      assert.equal(await ticks(), 2);
      edge = false;
    });

    await t.test("tasti: il comando giusto e un colpetto ciascuno", async () => {
      for (const [label, msg] of [["Indietro", { type: "nav", action: "back" }], ["Home", { type: "nav", action: "home" }], ["Play/Pausa", { type: "media", action: "playpause" }], ["Volume giù", { type: "volume", delta: -5 }], ["Volume su", { type: "volume", delta: 5 }]] as const) {
        await tapOn(label);
        assert.deepEqual(await take(), [msg], label);
        assert.equal(await ticks(), 1, label);
      }
    });

    await t.test("Mouse: cursore senza vibrazione, tocco = clic, due dita = scorri, finché non lo si spegne", async () => {
      await tapOn("Mouse");
      assert.equal(await ticks(), 1);
      assert.equal(await ev(`document.querySelector(".surf .tag").checkVisibility() && document.querySelector(".surf .tag").textContent`), "Mouse");
      await swipe([100, 300], [200, 300], 10);
      let m = await take();
      assert.ok(m.length > 0 && m.every((x) => x.type === "move"));
      const dx = m.reduce((n, x) => n + x.dx, 0);
      assert.ok(dx > 500 && dx <= 640, `circa 90-100 px di dito × 6,4: ${dx}`);
      await swipe([200, 300], [201, 300], 1);
      assert.deepEqual(await take(), [{ type: "click", button: "left" }]);
      await touch("touchStart", [150, 400], [220, 400]);
      for (let i = 1; i <= 5; i++) await touch("touchMove", [150, 400 - i * 20], [220, 400 - i * 20]);
      await touch("touchEnd");
      m = await take();
      assert.ok(m.length > 0 && m.every((x) => x.type === "scroll"));
      assert.ok(m.reduce((n, x) => n + x.dy, 0) > 2);
      assert.equal(await ticks(), 0, "il cursore non vibra mai");
      await ev(`import("/app/js/router.js").then((r) => { r.go("settings"); r.back(); })`);
      assert.equal(await ev(`document.querySelector(".surf").classList.contains("mouse")`), true, "resta acceso tornando dalle impostazioni");
      await tapOn("Mouse");
      await swipe([200, 300], [300, 300]);
      assert.deepEqual((await take()).map((x) => x.dir), ["right"]);
      await ticks();
    });

    await t.test("due dita senza Mouse: scorrimento subito; mai frecce, OK o clic, anche passando da uno a due dita e viceversa", async () => {
      assert.equal(await ev(`document.querySelector(".surf").classList.contains("mouse")`), false, "Mouse spento");
      const two = async (from: number, steps: number, dy: number) => {
        for (let i = 1; i <= steps; i++) await touch("touchMove", [150, from + i * dy], [220, from + i * dy]);
      };
      // Due dita che salgono: solo "scroll", verso il basso della pagina.
      await touch("touchStart", [150, 400], [220, 400]);
      await two(400, 5, -20);
      await touch("touchEnd");
      let m = await take();
      assert.ok(m.length > 0 && m.every((x) => x.type === "scroll"), JSON.stringify(m));
      assert.ok(m.reduce((n, x) => n + x.dy, 0) > 2);
      assert.equal(await ticks(), 0, "lo scorrimento non vibra");
      // Due dita appoggiate e alzate senza muoversi: niente (né OK né clic).
      await touch("touchStart", [150, 400], [220, 400]);
      await touch("touchEnd");
      assert.deepEqual(await take(), []);
      // Un dito che ha già fatto 60 px, poi arriva il secondo: niente freccia, solo scorrimento.
      await touch("touchStart", [150, 400]);
      for (let i = 1; i <= 3; i++) await touch("touchMove", [150 + i * 20, 400]);
      await touch("touchStart", [210, 400], [260, 400]);
      await two(400, 4, 15);
      // Si alza un dito, l'altro continua: il dito rimasto non fa un gesto suo.
      await touch("touchEnd", [210, 460]);
      for (let i = 1; i <= 3; i++) await touch("touchMove", [210 + i * 30, 460]);
      await touch("touchEnd");
      m = await take();
      assert.ok(m.every((x) => x.type === "scroll"), JSON.stringify(m));
      assert.ok(m.reduce((n, x) => n + x.dy, 0) < -1, "dita verso il basso: la pagina torna su");
      // Dopo il gesto a due dita, un dito solo torna a fare frecce e OK.
      await swipe([200, 300], [300, 305]);
      assert.deepEqual(await take(), [{ type: "nav", action: "dir", dir: "right" }]);
      await ticks();
    });

    await t.test("tastiera: scrive mentre digiti, Chiudi lascia il testo, Invio manda Invio e chiude", async () => {
      await tapOn("Tastiera");
      assert.equal(await ev(`document.activeElement.getAttribute("aria-label")`), "Testo da scrivere sul PC");
      await cdp("Input.insertText", { text: "ci" });
      await cdp("Input.insertText", { text: "ào" });
      assert.deepEqual(await take(), [{ type: "text", text: "ci" }, { type: "text", text: "ào" }]);
      const click = (text: string) => ev(`[...document.querySelectorAll("#sheet button")].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
      await click("Chiudi");
      assert.deepEqual(await take(), []);
      assert.equal(await ev(`document.getElementById("sheet").hidden`), true);
      await tapOn("Tastiera");
      await cdp("Input.insertText", { text: "x" });
      await click("Invio");
      assert.deepEqual(await take(), [{ type: "text", text: "x" }, { type: "key", key: "Enter" }]);
      assert.equal(await ev(`document.getElementById("sheet").hidden`), true);
      await ticks();
    });

    await t.test("zoom nel pannello Tastiera: solo con un sito aperto; − e + mandano lo zoom senza chiudere il pannello né togliere il fuoco al campo", async () => {
      await tapOn("Tastiera");
      assert.equal(await ev(`document.querySelector("#sheet .kzoom").hidden`), true, "sulla home la riga non c'è");
      client!.send(JSON.stringify({ type: "state", sites: [], settings: { sensitivity: 5 }, screenWidth: 1920, pairedPhones: 1, currentSiteId: "s1", currentZoom: 150 }));
      await wait(100);
      assert.equal(await ev(`document.querySelector("#sheet .kzoom").hidden`), false);
      assert.equal(await ev(`document.querySelector("#sheet .kzoom .v").textContent`), "150%");
      await tapOn("Zoom più");
      await wait(100);
      assert.equal(await ev(`document.querySelector("#sheet .kzoom .v").textContent`), "175%");
      await tapOn("Zoom meno");
      assert.deepEqual(await take(), [{ type: "zoom", dir: 1 }, { type: "zoom", dir: -1 }]);
      assert.equal(await ev(`document.getElementById("sheet").hidden`), false);
      assert.equal(await ev(`document.activeElement.getAttribute("aria-label")`), "Testo da scrivere sul PC");
      // Dimensioni: la riga sta nel foglio, i tasti sono comodi da toccare.
      const [w, hgt] = await ev<[number, number]>(`(() => { const r = document.querySelector('[aria-label="Zoom più"]').getBoundingClientRect(); return [r.width, r.height]; })()`);
      assert.ok(w >= 44 && hgt >= 44, `${w}x${hgt}`);
      client!.send(JSON.stringify({ type: "state", sites: [], settings: { sensitivity: 5 }, screenWidth: 1920, pairedPhones: 1, currentSiteId: null, currentZoom: 100 }));
      await wait(100);
      assert.equal(await ev(`document.querySelector("#sheet .kzoom").hidden`), true, "tornati alla home la riga sparisce");
      await ev(`[...document.querySelectorAll("#sheet button")].find((b) => b.textContent === "Chiudi").click()`);
      assert.deepEqual(await take(), []);
      assert.deepEqual(await ev("errori"), []);
    });

    await t.test("«Aa»: −, livello e + con un colpetto a scatto, nessun gesto sulla TV; ai limiti il tasto si spegne; alla home si chiude", async () => {
      const state = (site: string | null, z: number) => (client!.send(JSON.stringify({ type: "state", sites: [], settings: { sensitivity: 5 }, screenWidth: 1920, pairedPhones: 1, currentSiteId: site, currentZoom: z, zoom: { start: 150, sites: 0 } })), wait(100));
      const level = () => ev<string>(`document.querySelector(".zoom-sheet .level").textContent`);
      const press = async (sel: string) => {
        const [x, y] = await ev<P>(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        await touch("touchStart", [x, y]);
        await touch("touchEnd");
      };
      await state("s1", 150);
      await ticks();
      await press(".aa");
      assert.deepEqual(await take(), [], "il tocco su «Aa» non è un OK");
      assert.equal(await ticks(), 1);
      assert.equal(await level(), "150%");
      await press(".zoom-sheet [aria-label=Ingrandisci]");
      assert.deepEqual(await take(), [{ type: "zoom", dir: 1 }]);
      assert.equal(await level(), "175%");
      assert.equal(await ticks(), 1);
      await press(".zoom-sheet [aria-label=Rimpicciolisci]");
      assert.equal(await ticks(), 1);
      await press(".zoom-sheet .level");
      assert.deepEqual(await take(), [{ type: "zoom", dir: -1 }, { type: "zoom", reset: true }]);
      assert.equal(await level(), "150%");
      assert.equal(await ticks(), 1);
      await state("s1", 200);
      await press(".zoom-sheet [aria-label=Ingrandisci]");
      assert.deepEqual(await take(), [], "al massimo + è spento");
      assert.equal(await ticks(), 0);
      if (process.env.SALOTTO_SCATTI) {
        const { data } = (await cdp("Page.captureScreenshot", { format: "png" })) as { data: string };
        await writeFile(`${process.env.SALOTTO_SCATTI}/telefono-zoom.png`, Buffer.from(data, "base64"));
      }
      await state(null, 100);
      assert.equal(await ev(`document.getElementById("sheet").hidden`), true);
      assert.equal(await ev(`document.querySelector(".aa").checkVisibility()`), false);
      assert.deepEqual(await ev("errori"), []);
    });

    await t.test("vibrazione: spenta dalle impostazioni tace; dove l'interruttore non esiste nessun errore", async () => {
      await ev(`import("/app/js/haptics.js").then((h) => { if (!h.hapticsOn()) throw new Error("deve essere accesa di default"); h.setHaptics(false); })`);
      await swipe([200, 300], [300, 300]);
      assert.equal(await ticks(), 0);
      await ev(`import("/app/js/haptics.js").then((h) => h.setHaptics(true)); delete HTMLInputElement.prototype.switch;`);
      await swipe([200, 300], [300, 300]);
      assert.equal(await ticks(), 0);
      assert.equal((await take()).length, 2, "i comandi partono comunque");
      assert.deepEqual(await ev("errori"), []);
    });
  } finally {
    wss.close();
    for (const c of wss.clients) c.terminate();
    await chrome.stop();
  }
});
