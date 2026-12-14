import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { dpadMove, dpadOk, playPause, type DpadDeps, type Reply } from "../src/dpad.js";
import type { Probe } from "../src/pagectx.js";

type Box = { left: number; top: number; right: number; bottom: number; need?: boolean };
const hook: { pick?: (r: Box[], from: Box, dir: string) => number; nearestTo?: (r: Box[], x: number, y: number) => number } = {};
runInNewContext(await readFile(new URL("../src/dpad-inject.js", import.meta.url), "utf8"), { __SALOTTO_TEST__: hook });
const pick = hook.pick!;
const nearestTo = hook.nearestTo!;

const box = (x: number, y: number, w = 100, h = 60): Box => ({ left: x, top: y, right: x + w, bottom: y + h });
// griglia 3x3, passo 140x100
const grid = Array.from({ length: 9 }, (_, i) => box((i % 3) * 140, Math.floor(i / 3) * 100));

test("D-pad: in una griglia ogni freccia va al vicino giusto", () => {
  assert.equal(pick(grid, grid[4]!, "up"), 1);
  assert.equal(pick(grid, grid[4]!, "down"), 7);
  assert.equal(pick(grid, grid[4]!, "left"), 3);
  assert.equal(pick(grid, grid[4]!, "right"), 5);
});

test("D-pad: ai bordi non c'è nulla", () => {
  assert.equal(pick(grid, grid[0]!, "up"), -1);
  assert.equal(pick(grid, grid[0]!, "left"), -1);
  assert.equal(pick(grid, grid[8]!, "down"), -1);
  assert.equal(pick(grid, grid[8]!, "right"), -1);
  assert.equal(pick([], grid[0]!, "down"), -1);
});

test("D-pad: preferisce ciò che è in linea a ciò che è appena più vicino ma di lato", () => {
  const from = box(0, 0);
  const inLine = box(0, 160); // sotto, a 100 px
  const side = box(260, 70); // più vicino in altezza ma molto spostato
  assert.equal(pick([side, inLine], from, "down"), 1);
});

test("D-pad: di lato a fine riga non si salta in un'altra riga; un menu laterale visibile sì", () => {
  const card = box(300, 300);
  assert.equal(pick([box(200, 0, 160)], card, "left"), -1, "scheda sopra la riga, appena più a sinistra");
  assert.equal(pick([{ ...box(500, 600), need: true }], card, "right"), -1, "card fuori schermo di un'altra riga");
  assert.equal(pick([box(0, 0)], card, "left"), 0, "voce di un menu a sinistra, non allineata");
  assert.equal(pick([{ ...box(500, 300), need: true }], card, "right"), 0, "stessa riga, fuori schermo");
});

test("D-pad: giù non passa al vicino un po' più alto, ma alla riga sotto", () => {
  assert.equal(pick([box(120, 0, 100, 80), box(0, 200)], box(0, 0), "down"), 1);
});

test("D-pad: non sceglie mai se stesso né ciò che sta dietro", () => {
  const from = box(100, 100);
  const rects = [from, box(100, 0), box(100, 200)];
  assert.equal(pick(rects, from, "down"), 2);
  assert.equal(pick(rects, from, "up"), 1);
});

test("D-pad: elemento largo sotto più elementi stretti: si raggiunge da ognuno", () => {
  const banner = box(0, 120, 440, 60);
  const small = [box(0, 0, 100), box(170, 0, 100), box(340, 0, 100)];
  const rects = [...small, banner];
  for (let i = 0; i < 3; i++) assert.equal(pick(rects, small[i]!, "down"), 3);
  assert.equal(pick(rects, banner, "up"), 1, "dal banner si risale all'elemento con il centro più allineato");
});

test("D-pad: il focus parte dal centro dell'area visibile", () => {
  const rects = [box(0, 0), box(900, 500), box(400, 380), box(2000, 3000)];
  assert.equal(nearestTo(rects, 450, 400), 2);
  // un elemento che contiene il centro vince su uno vicino
  assert.equal(nearestTo([box(0, 0, 300, 300), box(300, 150, 50, 50)], 150, 150), 0);
  assert.equal(nearestTo([], 10, 10), -1);
});

// ---- Chi riceve la freccia: il focus iniettato o il tasto vero ----

const page = (o: Partial<Probe> = {}): Probe => ({ video: null, fullscreen: false, editing: false, cards: 0, selfNav: false, sw: 1920, ...o });
const film = { playing: true, muted: false, area: 0.9 };

/** Dipendenze finte: `log` è ciò che è stato fatto alla pagina, nell'ordine. */
function rig(p: Probe | null, replies: Record<string, Reply | null> = {}, o: { video?: boolean; focus?: string[] } = {}) {
  const log: string[] = [];
  const focus = [...(o.focus ?? [])];
  const d: DpadDeps = {
    probe: async () => p,
    call: async (cmd) => (log.push(`pagina:${cmd}`), replies[cmd] ?? null),
    key: async (k) => void log.push(`tasto:${k}`),
    click: async (x, y) => void log.push(`clic:${x},${y}`),
    playPause: async () => (log.push("playpause"), o.video ?? true),
    focus: async () => focus.shift(),
  };
  return { d, log };
}

test("freccia: PRIMA il focus iniettato, e se si sposta nessun tasto arriva al sito", async () => {
  const r = rig(page({ cards: 12 }), { right: { moved: true } });
  assert.deepEqual(await dpadMove("right", false, r.d), { edge: false, sw: 1920 });
  assert.deepEqual(r.log, ["pagina:right"]);
});

test("freccia al bordo: il focus non si sposta → edge, e niente tasto (farebbe solo scorrere la pagina)", async () => {
  const r = rig(page(), { down: { edge: true } });
  assert.equal((await dpadMove("down", false, r.d)).edge, true);
  assert.deepEqual(r.log, ["pagina:down"]);
});

test("freccia: tasto vero solo senza elementi cliccabili, senza script o senza risposta della pagina", async () => {
  for (const [p, reply] of [[page(), { none: true }], [page(), null], [null, null]] as const) {
    const r = rig(p, { down: reply });
    assert.equal((await dpadMove("down", false, r.d)).edge, false);
    assert.deepEqual(r.log, ["pagina:down", "tasto:ArrowDown"]);
  }
});

test("video in riproduzione o a schermo intero: la freccia va dritta al player e l'anello sparisce", async () => {
  for (const p of [page({ video: film, cards: 20 }), page({ fullscreen: true, video: { ...film, playing: false } })]) {
    const r = rig(p, { left: { moved: true } });
    assert.equal((await dpadMove("left", false, r.d)).edge, false);
    assert.deepEqual(r.log, ["pagina:forget", "tasto:ArrowLeft"]);
  }
  const paused = rig(page({ video: { ...film, playing: false } }), { left: { moved: true } });
  await dpadMove("left", false, paused.d);
  assert.deepEqual(paused.log, ["pagina:left"], "in pausa nella pagina ci si sposta tra i pulsanti");
});

test("navigazione del sito e pagine di Salotto: solo tasti veri; al bordo il focus della pagina non cambia", async () => {
  const site = rig(page());
  assert.deepEqual(await dpadMove("up", true, site.d), { edge: false });
  assert.deepEqual(site.log, ["tasto:ArrowUp"]);
  const moved = rig(page({ selfNav: true }), {}, { focus: ["a", "b"] });
  assert.equal((await dpadMove("up", false, moved.d)).edge, false);
  const still = rig(page({ selfNav: true }), {}, { focus: ["a", "a"] });
  assert.equal((await dpadMove("up", false, still.d)).edge, true);
  assert.deepEqual(still.log, ["tasto:ArrowUp"]);
});

test("OK: clic sull'elemento con l'anello; nel player play/pausa; in un campo Invio", async () => {
  let r = rig(page({ editing: true }), { active: { active: true } as Reply, ok: { x: 10, y: 20 } });
  await dpadOk(false, r.d);
  assert.deepEqual(r.log, ["pagina:active", "pagina:ok", "clic:10,20"]);
  r = rig(page({ editing: true }), { active: {} });
  await dpadOk(false, r.d);
  assert.deepEqual(r.log, ["pagina:active", "tasto:Enter"]);
  r = rig(page(), { active: {}, ok: { focused: true } });
  await dpadOk(false, r.d);
  assert.deepEqual(r.log, ["pagina:active", "pagina:ok"], "l'anello compare, nessun clic alla cieca");
  r = rig(page(), { active: {}, ok: { none: true } });
  await dpadOk(false, r.d);
  assert.equal(r.log.at(-1), "tasto:Enter");
  r = rig(page({ video: film }));
  await dpadOk(false, r.d);
  assert.deepEqual(r.log, ["pagina:forget", "playpause"]);
  r = rig(page({ fullscreen: true }), {}, { video: false });
  await dpadOk(false, r.d);
  assert.deepEqual(r.log, ["pagina:forget", "playpause", "tasto:Space"], "player in un riquadro esterno");
});

test("Play/Pausa senza video raggiungibile: Spazio solo a schermo intero, mai in una pagina normale (scorrerebbe)", async () => {
  const full = rig(page({ fullscreen: true }), {}, { video: false });
  assert.equal(await playPause(full.d), true);
  assert.deepEqual(full.log, ["playpause", "tasto:Space"]);
  const none = rig(page(), {}, { video: false });
  assert.equal(await playPause(none.d), false);
  assert.deepEqual(none.log, ["playpause"]);
});
