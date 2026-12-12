import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

type Box = { left: number; top: number; right: number; bottom: number };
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

test("D-pad: ai bordi non c'è nulla (la freccia farà scorrere)", () => {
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
