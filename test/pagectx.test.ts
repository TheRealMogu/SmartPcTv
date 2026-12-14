import { test } from "node:test";
import assert from "node:assert/strict";
import { CARDS_MIN, classify, HYSTERESIS_MS, Hysteresis, PageWatcher, parseProbe, probeExpression, type Probe, type VideoProbe } from "../src/pagectx.js";

const video = (o: Partial<VideoProbe> = {}): VideoProbe => ({ t: 10, d: 100, paused: false, ended: false, rate: 1, area: 0.8, fullscreen: false, subsAvailable: false, subsOn: false, ...o });
const probe = (o: Partial<Probe> = {}): Probe => ({ video: null, editing: false, cards: 0, salotto: false, origin: "https://sito.example", sw: 1920, sh: 1080, ...o });

test("classificatore: nessuna lettura = Pagina", () => {
  assert.equal(classify(null), "pagina");
});

test("classificatore: Testo vince su tutto", () => {
  assert.equal(classify(probe({ editing: true, video: video(), cards: 40 })), "testo");
});

test("classificatore: Video = visibile e in riproduzione", () => {
  assert.equal(classify(probe({ video: video({ area: 0.3 }) })), "video");
  assert.equal(classify(probe({ video: video({ area: 0.3, paused: true }) }), ), "pagina", "piccolo e fermo non conta");
  assert.equal(classify(probe({ video: video({ area: 0.1 }), cards: 20 })), "catalogo", "anteprima piccola in un catalogo");
  assert.equal(classify(probe({ video: video({ area: 0.19 }) })), "pagina", "sotto la soglia di area");
  assert.equal(classify(probe({ video: video({ ended: true, area: 0.3 }) })), "pagina");
});

test("classificatore: un video grande resta Video anche in pausa", () => {
  assert.equal(classify(probe({ video: video({ paused: true, area: 0.5 }) })), "video");
  assert.equal(classify(probe({ video: video({ paused: true, area: 0.49 }), cards: 3 })), "pagina");
});

test("classificatore: Catalogo = abbastanza card cliccabili, o una pagina di Salotto", () => {
  assert.equal(classify(probe({ cards: CARDS_MIN })), "catalogo");
  assert.equal(classify(probe({ cards: CARDS_MIN - 1 })), "pagina");
  assert.equal(classify(probe({ salotto: true })), "catalogo");
  assert.equal(classify(probe({ video: video(), cards: 30 })), "video", "il video vince sul catalogo");
});

test("isteresi: cambia solo dopo 700 ms di lettura costante", () => {
  const h = new Hysteresis<string>("a");
  assert.equal(h.feed("b", 1000), "a");
  assert.equal(h.feed("b", 1000 + HYSTERESIS_MS - 1), "a");
  assert.equal(h.feed("b", 1000 + HYSTERESIS_MS), "b");
  assert.equal(h.value, "b");
});

test("isteresi: una lettura diversa isolata azzera l'attesa; tornare al valore attuale la annulla", () => {
  const h = new Hysteresis<string>("a");
  h.feed("b", 0);
  h.feed("c", 400); // cambia candidato: riparte
  assert.equal(h.feed("c", 400 + 699), "a");
  assert.equal(h.feed("c", 400 + 700), "c");
  const k = new Hysteresis<string>("a");
  k.feed("b", 0);
  k.feed("a", 300); // fotogramma di passaggio: nessun cambio
  assert.equal(k.feed("b", 900), "a", "l'attesa riparte da capo");
  assert.equal(k.feed("b", 1600), "b");
  assert.equal(HYSTERESIS_MS, 700);
});

test("parseProbe: risposte rovinate o fuori misura non passano", () => {
  assert.equal(parseProbe(null), null);
  assert.equal(parseProbe("non json"), null);
  assert.equal(parseProbe("5"), null);
  const p = parseProbe(JSON.stringify({ video: { t: -5, d: "x", area: 7, paused: "sì" }, editing: 1, cards: -3, sw: 99999999, origin: "x".repeat(500) }))!;
  assert.equal(p.video!.t, 0);
  assert.equal(p.video!.d, 0);
  assert.equal(p.video!.area, 1);
  assert.equal(p.video!.paused, false);
  assert.equal(p.editing, false);
  assert.equal(p.cards, 0);
  assert.equal(p.sw, 16384);
  assert.equal(p.origin.length, 200);
});

test("probe: l'espressione non scrive nella pagina e non fa richieste", () => {
  const e = probeExpression("http://127.0.0.1:3000");
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|\.src\s*=|innerHTML|appendChild|\.click\(|\.play\(|\.pause\(|localStorage|document\.cookie/.test(e));
  assert.ok(e.includes('"http://127.0.0.1:3000"'));
});

test("PageWatcher: tempo simulato — cambio di contesto dopo 700 ms, si avvisa solo quando qualcosa cambia", async () => {
  let now = 0;
  let current: Probe = probe();
  const seen: string[] = [];
  const w = new PageWatcher((s) => seen.push(s.ctx), async () => current, () => now);
  await w.tick(); // primo stato: la pagina è "pagina" finché l'isteresi non conferma
  assert.deepEqual(seen, ["pagina"]);
  current = probe({ cards: 20 });
  now = 1000; await w.tick(); // prima lettura Catalogo: si aspetta
  assert.deepEqual(seen, ["pagina"]);
  now = 1699; await w.tick();
  assert.deepEqual(seen, ["pagina"]);
  now = 1700; await w.tick();
  assert.deepEqual(seen, ["pagina", "catalogo"]);
  now = 2700; await w.tick(); // nulla è cambiato: nessun messaggio
  assert.deepEqual(seen, ["pagina", "catalogo"]);
  // Parte un video: la posizione cambia ogni secondo e arriva ogni secondo, ma il contesto no
  current = probe({ video: video({ t: 5 }) });
  now = 3000; await w.tick();
  now = 3800; await w.tick();
  assert.equal(seen.at(-1), "video");
  const n = seen.length;
  current = probe({ video: video({ t: 6 }) });
  now = 4800; await w.tick();
  assert.equal(seen.length, n + 1, "una nuova posizione del video si comunica");
  current = probe({ video: video({ t: 6.2 }) });
  now = 4900; await w.tick();
  assert.equal(seen.length, n + 1, "la stessa posizione al secondo non si ripete");
});

test("PageWatcher: Chrome non risponde = Pagina, senza errori", async () => {
  const seen: string[] = [];
  const w = new PageWatcher((s) => seen.push(s.ctx), async () => null, () => 0);
  await w.tick();
  assert.equal(w.state.ctx, "pagina");
  assert.equal(w.state.video, null);
});

test("PageWatcher: i controlli che non rispondono si ricordano per sito e si comunicano", async () => {
  let now = 0;
  const states: Array<string[] | undefined> = [];
  const read = async () => probe({ video: video(), origin: "https://uno.example" });
  const w = new PageWatcher((s) => states.push(s.video?.blocked), read, () => now);
  await w.tick();
  w.markBlocked("subs");
  now = 100; await w.tick();
  assert.deepEqual(states.at(-1), ["subs"]);
  // Un altro sito non eredita il blocco
  const w2read = async () => probe({ video: video(), origin: "https://due.example" });
  const w2 = new PageWatcher((s) => states.push(s.video?.blocked), w2read, () => now);
  await w2.tick();
  assert.deepEqual(states.at(-1), []);
});

test("PageWatcher: con un telefono si legge ogni ~300 ms e il cambio arriva entro ~1 s, non 2", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const t0 = Date.now();
  let current: Probe = probe();
  let reads = 0;
  const seen: Array<{ at: number; ctx: string }> = [];
  const w = new PageWatcher(
    (s) => seen.push({ at: Date.now() - t0, ctx: s.ctx }),
    async () => (reads++, current),
    () => Date.now(),
  );
  w.start();
  const advance = async (ms: number) => { for (let i = 0; i < ms; i += 50) { t.mock.timers.tick(50); await new Promise((r) => setImmediate(r)); } };
  await advance(1000);
  assert.ok(reads >= 3 && reads <= 5, `circa 1 lettura ogni 300 ms (${reads})`);
  assert.deepEqual(seen.map((x) => x.ctx), ["pagina"]);
  const changeAt = Date.now() - t0;
  current = probe({ cards: 20 });
  await advance(2000);
  const sw = seen.find((x) => x.ctx === "catalogo");
  assert.ok(sw, "il cambio arriva");
  const delay = sw!.at - changeAt;
  assert.ok(delay >= HYSTERESIS_MS && delay <= 1000 + 300, `ritardo ${delay} ms: tra 700 ms e circa 1 s`);
  // Senza telefoni (stop) non si legge più.
  w.stop();
  const before = reads;
  await advance(2000);
  assert.equal(reads, before);
  // stop e start ravvicinati non raddoppiano il ciclo
  w.start(); w.stop(); w.start();
  const b2 = reads;
  await advance(1000);
  assert.ok(reads - b2 <= 5, `un solo ciclo (${reads - b2})`);
  w.stop();
});

test("PageWatcher: la lettura immediata dopo un comando non parte senza telefoni (controllo fermo)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let reads = 0;
  const w = new PageWatcher(() => {}, async () => (reads++, probe()), () => Date.now());
  await w.refresh();
  assert.equal(reads, 0, "mai avviato: nessuna lettura");
  w.start();
  t.mock.timers.tick(0);
  await new Promise((r) => setImmediate(r));
  const after = reads;
  await w.refresh();
  assert.equal(reads, after + 1, "con un telefono la lettura immediata c'è");
  w.stop();
  const stopped = reads;
  await w.refresh();
  assert.equal(reads, stopped, "ultimo telefono scollegato: niente più letture");
});
