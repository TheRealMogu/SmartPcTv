import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error modulo del telefono (JavaScript puro, senza DOM)
import * as S from "../public/app/js/surface.js";

function rig(mouse: boolean) {
  const ev: any[] = [];
  const state = { mouse };
  const s = new S.Surface({ onMove: (dx: number, dy: number) => ev.push(["move", dx, dy]), onSwipe: (dir: string) => ev.push([dir]), onTap: (m: boolean) => ev.push([m ? "clic" : "ok"]) }, () => state.mouse);
  return { s, ev, state };
}

test("soglie del mockup", () => {
  assert.deepEqual([S.SWIPE_DIST, S.TAP_DIST, S.TAP_MS], [30, 10, 350]);
});

test("scorrimento: una freccia nella direzione, una sola, quando il dito si alza", () => {
  for (const [x, y, dir] of [[60, 10, "right"], [-60, 10, "left"], [10, 60, "down"], [10, -60, "up"]] as const) {
    const { s, ev } = rig(false);
    s.down(100, 100, 0);
    for (let i = 1; i <= 10; i++) s.move(100 + (x * i) / 10, 100 + (y * i) / 10);
    assert.deepEqual(ev, [], "niente finché il dito è giù");
    s.up(100 + x, 100 + y, 150);
    assert.deepEqual(ev, [[dir]]);
  }
});

test("scorrimento lungo o lento: sempre un passo solo", () => {
  const { s, ev } = rig(false);
  s.down(0, 0, 0);
  s.move(400, 0);
  s.up(400, 0, 2500);
  assert.deepEqual(ev, [["right"]]);
});

test("soglia: 30 px bastano, 29 no; e tornare indietro annulla", () => {
  let r = rig(false);
  r.s.down(0, 0, 0); r.s.up(30, 0, 100);
  assert.deepEqual(r.ev, [["right"]]);
  r = rig(false);
  r.s.down(0, 0, 0); r.s.up(29, 0, 100);
  assert.deepEqual(r.ev, []);
  r = rig(false);
  r.s.down(0, 0, 0); r.s.move(80, 0); r.s.up(2, 0, 200);
  assert.deepEqual(r.ev, [], "andata e ritorno: né freccia né OK");
});

test("tocco: sotto 10 px e 350 ms = OK; più lungo o più largo niente", () => {
  let r = rig(false);
  r.s.down(0, 0, 0); r.s.up(6, 6, 349);
  assert.deepEqual(r.ev, [["ok"]]);
  r = rig(false);
  r.s.down(0, 0, 0); r.s.up(0, 0, 350);
  assert.deepEqual(r.ev, []);
  r = rig(false);
  r.s.down(0, 0, 0); r.s.up(10, 0, 100);
  assert.deepEqual(r.ev, []);
});

test("Mouse: trascina = cursore relativo, mai frecce; tocco = clic, anche se il dito trema", () => {
  let r = rig(true);
  r.s.down(0, 0, 0); r.s.move(5, 0); r.s.move(15, 2); r.s.move(80, 2); r.s.up(80, 2, 200);
  assert.deepEqual(r.ev, [["move", 10, 2], ["move", 65, 0]]);
  r = rig(true);
  r.s.down(0, 0, 0); r.s.move(2, 1); r.s.up(2, 1, 120);
  assert.deepEqual(r.ev, [["clic"]], "il cursore non si sposta prima del clic");
});

test("il modo si fissa quando il dito si appoggia; annullare toglie il gesto", () => {
  const { s, ev, state } = rig(false);
  s.down(0, 0, 0);
  state.mouse = true;
  s.move(50, 0); s.up(50, 0, 100);
  assert.deepEqual(ev, [["right"]]);
  s.down(0, 0, 0); s.cancel(); s.up(50, 0, 100);
  assert.equal(ev.length, 1);
});

test("guadagno del cursore: default circa 300 px di dito per tutta la larghezza", () => {
  assert.equal(S.fingerPxForWidth(5), 300);
  assert.equal(S.fingerPxForWidth(undefined), 300);
  assert.ok(S.fingerPxForWidth(1) > S.fingerPxForWidth(10));
  assert.equal(S.cursorGain(5, 1920), 6.4);
  assert.equal(S.cursorGain(99, 1920), S.cursorGain(10, 1920));
  assert.equal(S.cursorGain(5, 0), 1 / 300, "larghezza sconosciuta: minimo 1 px");
});
