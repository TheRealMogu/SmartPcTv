import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error modulo del telefono (JavaScript puro, senza DOM)
import * as S from "../public/app/js/surface.js";

function rig(panel: string) {
  const ev: any[] = [];
  const s = new S.Surface({ onMove: (dx: number, dy: number) => ev.push(["move", dx, dy]), onFlick: (dx: number, dy: number) => ev.push(["flick", dx, dy]), onTap: () => ev.push(["tap"]) }, () => panel);
  return { s, ev };
}

test("soglie del mockup", () => {
  assert.equal(S.FLICK_DIST, 36);
  assert.equal(S.FLICK_MS, 260);
  assert.equal(S.GATE_MS, 260);
  assert.equal(S.TAP_DIST, 10);
  assert.equal(S.TAP_MS, 320);
  assert.equal(S.CURSOR_HIDE_MS, 3000);
});

test("scatto: oltre 36 px in meno di 260 ms con Frecce o Media", () => {
  for (const panel of ["catalogo", "video"]) {
    const { s, ev } = rig(panel);
    s.down(100, 100, 0);
    s.move(140, 100, 60);
    s.up(150, 100, 120);
    assert.deepEqual(ev, [["flick", 50, 0]], panel);
  }
});

test("scatto: 36 px esatti o 260 ms esatti non bastano", () => {
  let r = rig("catalogo");
  r.s.down(0, 0, 0); r.s.up(36, 0, 100);
  assert.deepEqual(r.ev, [], "36 px non è oltre 36");
  r = rig("catalogo");
  r.s.down(0, 0, 0); r.s.up(60, 0, 260);
  assert.deepEqual(r.ev, [], "260 ms non è meno di 260");
  r = rig("catalogo");
  r.s.down(0, 0, 0); r.s.up(37, 0, 259);
  assert.deepEqual(r.ev, [["flick", 37, 0]]);
});

test("nei primi 260 ms il movimento del cursore resta in attesa con Frecce e Media", () => {
  for (const panel of ["catalogo", "video"]) {
    const { s, ev } = rig(panel);
    s.down(0, 0, 0);
    s.move(5, 0, 50);
    s.move(10, 0, 259);
    assert.deepEqual(ev, [], `${panel}: niente cursore nei primi 260 ms`);
    s.move(20, 0, 260);
    assert.deepEqual(ev, [["move", 10, 0]], `${panel}: dopo, il cursore si muove (dal punto dell'ultimo evento)`);
  }
});

test("con Trackpad e Testo il cursore parte subito", () => {
  for (const panel of ["pad", "testo"]) {
    const { s, ev } = rig(panel);
    s.down(0, 0, 0);
    s.move(8, 3, 16);
    assert.deepEqual(ev, [["move", 8, 3]], panel);
  }
});

test("trascinamento lento: nessuno scatto né tocco alla fine", () => {
  const { s, ev } = rig("catalogo");
  s.down(0, 0, 0);
  s.move(30, 0, 300);
  s.move(80, 0, 400);
  s.up(80, 0, 450);
  assert.deepEqual(ev, [["move", 30, 0], ["move", 50, 0]]);
});

test("movimenti minuscoli (< 0,5 px) non contano", () => {
  const { s, ev } = rig("pad");
  s.down(0, 0, 0);
  s.move(0.2, 0.1, 20);
  s.up(0.2, 0.1, 100);
  assert.deepEqual(ev, [["tap"]]);
});

test("tocco: sotto 10 px e 320 ms; lungo o largo no", () => {
  let r = rig("pad");
  r.s.down(0, 0, 0); r.s.up(3, 3, 150);
  assert.deepEqual(r.ev, [["tap"]]);
  r = rig("pad");
  r.s.down(0, 0, 0); r.s.up(3, 0, 320);
  assert.deepEqual(r.ev, [], "320 ms: troppo lungo");
  r = rig("pad");
  r.s.down(0, 0, 0); r.s.up(12, 0, 100);
  assert.deepEqual(r.ev, [], "12 px: né tocco né scatto nel Trackpad (solo in Frecce/Media è scatto)");
});

test("nel Trackpad uno scatto veloce è comunque movimento, non scatto", () => {
  const { s, ev } = rig("pad");
  s.down(0, 0, 0);
  s.move(30, 0, 40);
  s.up(60, 0, 100);
  assert.deepEqual(ev, [["move", 30, 0]]);
});

test("azioni del tocco: clic se il cursore si vede; senza cursore OK in catalogo, play/pausa in video", () => {
  assert.equal(S.tapAction("catalogo", true), "click");
  assert.equal(S.tapAction("video", true), "click");
  assert.equal(S.tapAction("catalogo", false), "ok");
  assert.equal(S.tapAction("video", false), "playpause");
  assert.equal(S.tapAction("pad", false), "click");
  assert.equal(S.tapAction("testo", false), "click");
});

test("azioni dello scatto: freccia, ±10 s, volume", () => {
  assert.deepEqual(S.flickAction("catalogo", 50, 10), { kind: "dir", dir: "right" });
  assert.deepEqual(S.flickAction("catalogo", -50, 10), { kind: "dir", dir: "left" });
  assert.deepEqual(S.flickAction("catalogo", 5, 50), { kind: "dir", dir: "down" });
  assert.deepEqual(S.flickAction("catalogo", 5, -50), { kind: "dir", dir: "up" });
  assert.deepEqual(S.flickAction("video", 50, 0), { kind: "seek", delta: 10 });
  assert.deepEqual(S.flickAction("video", -50, 0), { kind: "seek", delta: -10 });
  assert.deepEqual(S.flickAction("video", 0, -50), { kind: "volume", delta: 5 });
  assert.deepEqual(S.flickAction("video", 0, 50), { kind: "volume", delta: -5 });
  assert.deepEqual(S.flickAction("pad", 50, 0), { kind: null });
});

test("guadagno del cursore: default circa 300 px di dito per tutta la larghezza", () => {
  assert.equal(S.fingerPxForWidth(5), 300);
  assert.equal(S.fingerPxForWidth(undefined), 300);
  assert.ok(S.fingerPxForWidth(1) > S.fingerPxForWidth(10));
  assert.equal(S.cursorGain(5, 1920), 6.4);
  assert.equal(S.cursorGain(99, 1920), S.cursorGain(10, 1920));
  assert.equal(S.cursorGain(5, 0), 1 / 300, "larghezza sconosciuta: minimo 1 px");
});

test("scelta del pannello: Auto segue il contesto, a mano resta fisso, Tastiera forza il Testo", () => {
  const f = S.panelFor;
  assert.equal(f({ mode: "auto", ctx: "catalogo" }), "catalogo");
  assert.equal(f({ mode: "auto", ctx: "video" }), "video");
  assert.equal(f({ mode: "auto", ctx: "testo" }), "testo");
  assert.equal(f({ mode: "auto", ctx: "pagina" }), "pad");
  assert.equal(f({ mode: "trackpad", ctx: "video" }), "pad");
  assert.equal(f({ mode: "frecce", ctx: "pagina" }), "catalogo");
  assert.equal(f({ mode: "media", ctx: "catalogo" }), "video");
  assert.equal(f({ mode: "media", ctx: "video", kbd: true }), "testo");
  assert.equal(f({ mode: "auto", ctx: "boh" }), "pad");
});

test("Annulla del toast fissa il modo manuale del contesto precedente", () => {
  assert.equal(S.UNDO_MODE.catalogo, "frecce");
  assert.equal(S.UNDO_MODE.video, "media");
  assert.equal(S.UNDO_MODE.pagina, "trackpad");
  assert.equal(S.UNDO_MODE.testo, "trackpad");
  assert.equal(S.CTX_NAMES.video, "Video");
});
