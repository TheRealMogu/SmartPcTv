// Le frecce su un Chrome VERO, in pagine che scorrono: il difetto era che la pagina scorreva e il focus restava fermo.
// Saltata se non c'è un Chrome/Chromium.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findChrome, realChrome } from "./helpers.js";

const bin = findChrome();
const STYLE = `<!doctype html><meta charset=utf-8><style>body{margin:0;font:16px sans-serif}a,button{display:block;box-sizing:border-box;background:#ccd;border:0}</style>`;
const PAGES: Record<string, string> = {
  "/tv": `<title>home</title><button id=a onclick="window.clic='a'">A</button><button id=b autofocus onclick="window.clic='b'" style="width:200px;height:90px">B</button>`,
  // Intestazione fissa con schede, righe di card che scorrono di lato, pagina alta: come un catalogo.
  "/catalogo": `${STYLE}<style>html{scroll-behavior:smooth}
    nav{position:sticky;top:0;height:80px;display:flex;gap:20px;background:#fff;z-index:5}nav a{width:160px;height:60px}
    .riga{display:flex;gap:20px;overflow-x:auto;margin:60px 20px;height:300px}.riga a{flex:none;width:300px;height:300px}
    .nascosto{position:absolute;left:-9999px;width:200px;height:50px}.menu{height:0;overflow:hidden}.menu a{height:60px}</style>
    <a class=nascosto id=salta href="#x">Salta</a>
    <nav>${[0, 1, 2].map((i) => `<a id=s${i} href="#s${i}">Scheda ${i}</a>`).join("")}</nav><div class=menu><a id=chiuso href="#m">Menu</a></div>
    ${[0, 1, 2, 3, 4].map((r) => `<div class=riga>${[0, 1, 2, 3, 4, 5, 6, 7].map((c) => `<a id=c${r}${c} href="#c${r}${c}" onclick="window.clic='c${r}${c}'">${r}.${c}</a>`).join("")}</div>`).join("")}`,
  // Solo testo: non c'è niente di cliccabile.
  "/testo": `${STYLE}<div style="height:4000px">Testo</div>`,
  // Una finestra aperta sopra una pagina che continua sotto.
  "/finestra": `${STYLE}<div style="height:3000px;padding-top:1200px"><a id=sotto href="#a" style="width:300px;height:80px">Sotto</a></div>
    <div style="position:fixed;inset:0;background:#0008"><button id=si style="position:absolute;left:500px;top:300px;width:200px;height:60px">Sì</button></div>`,
  "/film": `${STYLE}<video id=v style="width:100vw;height:90vh;display:block" muted></video><button id=b style="width:200px;height:50px">Altro</button>
    <script>const c=document.createElement("canvas");c.width=c.height=64;const g=c.getContext("2d");setInterval(()=>g.fillRect(Math.random()*64,0,9,9),50);v.srcObject=c.captureStream(20);window.tasti=[];addEventListener("keydown",e=>tasti.push(e.key));</script>`,
};

test("frecce e OK su Chrome vero", { skip: bin ? false : "nessun Chrome/Chromium trovato" }, async (t) => {
  const chrome = await realChrome(bin!, 3996, (req, res) => res.setHeader("content-type", "text/html").end(PAGES[req.url!.split("?")[0]!] ?? ""));
  const d = await import("../src/dpad.js");
  const { ev, cdp } = chrome;
  try {
    await cdp("Page.enable");
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: await d.dpadSource() });
    /** L'elemento sotto l'anello: l'anello sta in uno shadow DOM chiuso, quindi si chiede allo script dove farebbe clic. */
    const focused = () => ev<string>(`(() => { const r = window[${JSON.stringify(d.DPAD_FN)}]("ok"); const e = r && document.elementFromPoint(r.x, r.y); return e ? e.id : ""; })()`);
    const go = (dir: "up" | "down" | "left" | "right") => d.dpadMove(dir, false);
    const visible = (id: string) => ev<boolean>(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1; })()`);

    await t.test("ogni freccia sposta il focus di un elemento, e la pagina scorre solo per mostrarlo", async () => {
      await chrome.open("/catalogo");
      await go("down"); // compare vicino al centro
      const start = await focused();
      assert.match(start, /^c0\d$/);
      const col = start[2];
      const y0 = await ev<number>("scrollY");
      await go("left");
      assert.equal(await focused(), `c0${Number(col) - 1}`);
      assert.equal(await ev("scrollY"), y0, "a sinistra la pagina non si muove");
      await go("right");
      for (const r of [1, 2, 3, 4]) {
        assert.equal((await go("down")).edge, false);
        const now = await focused();
        assert.match(now, new RegExp(`^c${r}`), `riga ${r}`);
        assert.ok(await visible(now), `${now} è in vista`);
      }
    });

    await t.test("in fondo: edge, il focus resta e la pagina non scorre", async () => {
      const was = await focused();
      const y = await ev<number>("scrollY");
      assert.equal((await go("down")).edge, true);
      assert.equal(await focused(), was);
      assert.equal(await ev("scrollY"), y);
    });

    await t.test("una riga che scorre di lato: si arriva all'ultima card, anche fuori schermo", async () => {
      let edge = false;
      for (let i = 0; i < 12 && !edge; i++) edge = (await go("right")).edge;
      assert.ok(edge);
      assert.equal(await focused(), "c47");
      assert.ok(await visible("c47"));
    });

    await t.test("si torna su fino alle schede, anche sotto l'intestazione fissa; menu chiusi ed elementi fuori pagina non contano", async () => {
      const seen: string[] = [];
      for (let i = 0; i < 12 && !(await go("up")).edge; i++) seen.push(await focused());
      assert.deepEqual(seen.slice(0, 4).map((x) => x.slice(0, 2)), ["c3", "c2", "c1", "c0"], seen.join(" "));
      assert.match(seen.at(-1)!, /^s\d$/);
      for (let i = 0; i < 4; i++) await go("left");
      assert.equal(await focused(), "s0");
      assert.equal((await go("left")).edge, true, "«Salta al contenuto» a sinistra di tutto non si raggiunge");
    });

    await t.test("OK fa clic vero sull'elemento con l'anello", async () => {
      await go("down");
      const id = await focused();
      await d.dpadOk(false);
      assert.equal(await ev("window.clic"), id);
    });

    await t.test("l'elemento sparisce (il sito ridisegna): si riparte da lì, non dal centro", async () => {
      await chrome.open("/catalogo");
      await go("down"); await go("left"); await go("left");
      const id = await focused();
      await ev(`(() => { const e = document.getElementById("${id}"); e.replaceWith(e.cloneNode(true)); })()`);
      await new Promise((r) => setTimeout(r, 100));
      await go("right");
      assert.equal(await focused(), `c0${Number(id[2]) + 1}`);
    });

    await t.test("il sito nasconde l'elemento senza toglierlo: l'anello sparisce", async () => {
      await go("left");
      const active = () => ev<boolean>(`window[${JSON.stringify(d.DPAD_FN)}]("active").active`);
      assert.equal(await active(), true);
      await ev(`document.querySelectorAll(".riga, nav").forEach((e) => (e.style.display = "none"))`);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(await active(), false);
    });

    await t.test("niente di cliccabile: arriva il tasto vero e la pagina scorre", async () => {
      await chrome.open("/testo");
      assert.equal((await go("down")).edge, false);
      await new Promise((r) => setTimeout(r, 400));
      assert.ok((await ev<number>("scrollY")) > 0);
    });

    await t.test("una finestra aperta: non si scappa dietro", async () => {
      await chrome.open("/finestra");
      await go("down");
      assert.equal(await focused(), "si");
      assert.equal((await go("down")).edge, true);
      assert.equal(await focused(), "si");
    });

    await t.test("home TV: il primo OK preme il pulsante che ha già il focus", async () => {
      await chrome.open("/tv", "127.0.0.1");
      await ev("b.focus()");
      await d.dpadOk(false);
      assert.equal(await ev("window.clic"), "b");
    });

    await t.test("video: fermo ci si sposta tra i pulsanti; in riproduzione la freccia va al player e OK mette in pausa", async () => {
      await chrome.open("/film");
      await go("down");
      assert.equal(await focused(), "b");
      assert.deepEqual(await ev("tasti"), []);
      await ev("v.play()");
      await go("right");
      await go("left");
      assert.deepEqual(await ev("tasti"), ["ArrowRight", "ArrowLeft"]);
      await d.dpadOk(false);
      assert.equal(await ev("v.paused"), true);
      await ev("v.play()");
      await ev("v.requestFullscreen()", { userGesture: true });
      await ev("v.pause()");
      await go("right");
      assert.equal((await ev<string[]>("tasti")).length, 3, "a schermo intero anche in pausa");
    });
  } finally {
    await chrome.stop();
  }
});
