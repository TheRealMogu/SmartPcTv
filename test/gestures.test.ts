import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error modulo JS del browser, senza tipi
import { Gestures, baseGain, accel } from "../public/app/js/gestures.js";

type Ev = [string, ...unknown[]];
function rig(sens = 5) {
  const ev: Ev[] = [];
  const g = new Gestures(
    {
      move: (dx: number, dy: number) => ev.push(["move", Math.round(dx), Math.round(dy)]),
      click: (b: string) => ev.push(["click", b]),
      down: (b: string) => ev.push(["down", b]),
      up: (b: string) => ev.push(["up", b]),
      scroll: (dx: number, dy: number) => ev.push(["scroll", +dx.toFixed(2), +dy.toFixed(2)]),
    },
    { sensitivity: sens },
  );
  return { g, ev };
}

test("un dito che scorre sposta il cursore (e non clicca)", () => {
  const { g, ev } = rig();
  g.down(1, 100, 100, 0);
  g.move(1, 110, 100, 16);
  g.move(1, 120, 100, 32);
  g.up(1, 48);
  assert.ok(ev.filter((e) => e[0] === "move").length === 2);
  assert.ok(!ev.some((e) => e[0] === "click"));
  assert.ok((ev[0]![1] as number) > 10, "il guadagno amplifica lo spostamento");
});

test("tocco = clic sinistro", () => {
  const { g, ev } = rig();
  g.down(1, 50, 50, 0);
  g.up(1, 120);
  assert.deepEqual(ev, [["click", "left"]]);
});

test("un tocco lungo non è un clic", () => {
  const { g, ev } = rig();
  g.down(1, 50, 50, 0);
  g.up(1, 600);
  assert.deepEqual(ev, []);
});

test("due dita che scorrono = scroll in tacche, pagina naturale", () => {
  const { g, ev } = rig();
  g.down(1, 100, 200, 0);
  g.down(2, 140, 200, 5);
  g.move(1, 100, 172, 20); // dita verso l'alto: la pagina va in basso (dy positivo)
  g.move(2, 140, 172, 20);
  g.up(1, 40);
  g.up(2, 45);
  const s = ev.filter((e) => e[0] === "scroll");
  assert.equal(s.length, 2);
  assert.ok((s[0]![2] as number) > 0);
  assert.ok(!ev.some((e) => e[0] === "click"));
  assert.ok(!ev.some((e) => e[0] === "move"));
});

test("tocco con due dita = clic destro", () => {
  const { g, ev } = rig();
  g.down(1, 100, 100, 0);
  g.down(2, 150, 100, 10);
  g.up(1, 90);
  g.up(2, 95);
  assert.deepEqual(ev, [["click", "right"]]);
});

test("doppio tocco = due clic sinistri ravvicinati", () => {
  const { g, ev } = rig();
  g.down(1, 80, 80, 0);
  g.up(1, 60);
  g.down(1, 82, 81, 200);
  g.up(1, 260);
  assert.deepEqual(ev, [["click", "left"], ["click", "left"]]);
});

test("doppio tocco e trascina = down, move, up", () => {
  const { g, ev } = rig();
  g.down(1, 80, 80, 0);
  g.up(1, 60); // primo tocco: clic
  g.down(1, 80, 80, 200);
  g.move(1, 100, 80, 230); // si muove: inizia il trascinamento
  g.move(1, 130, 80, 250);
  g.up(1, 300);
  assert.deepEqual(ev.map((e) => e[0]), ["click", "down", "move", "move", "up"]);
});

test("doppio tocco e tieni premuto (senza muovere) = down, poi up al rilascio", () => {
  const { g, ev } = rig();
  g.down(1, 80, 80, 0);
  g.up(1, 60);
  g.down(1, 80, 80, 200);
  g.hold(400);
  g.up(1, 700);
  assert.deepEqual(ev.map((e) => e[0]), ["click", "down", "up"]);
});

test("due tocchi lontani non sono un doppio tocco", () => {
  const { g, ev } = rig();
  g.down(1, 10, 10, 0);
  g.up(1, 50);
  g.down(1, 300, 300, 150);
  g.move(1, 320, 300, 170);
  g.up(1, 200);
  assert.deepEqual(ev.map((e) => e[0]), ["click", "move"]);
});

test("cancel durante un trascinamento rilascia il tasto", () => {
  const { g, ev } = rig();
  g.down(1, 80, 80, 0);
  g.up(1, 60);
  g.down(1, 80, 80, 200);
  g.move(1, 120, 80, 220);
  g.cancel();
  assert.equal(ev.at(-1)![0], "up");
});

test("sensibilità e accelerazione crescono", () => {
  assert.ok(baseGain(10) > baseGain(5) && baseGain(5) > baseGain(1));
  assert.ok(accel(2) > accel(0.1) && accel(0) === 1);
  assert.equal(baseGain(99), baseGain(10));
});

// @ts-expect-error modulo JS del browser, senza tipi
import { diffText } from "../public/app/js/textdiff.js";

test("diffText: aggiunte, cancellazioni e correzioni", () => {
  assert.deepEqual(diffText("", "ciao"), { del: 0, add: "ciao" });
  assert.deepEqual(diffText("ciao", "ciao mondo"), { del: 0, add: " mondo" });
  assert.deepEqual(diffText("ciao mondo", "ciao"), { del: 6, add: "" });
  assert.deepEqual(diffText("teh", "the"), { del: 2, add: "he" }); // correzione automatica
  assert.deepEqual(diffText("perché", "perche"), { del: 1, add: "e" });
  assert.deepEqual(diffText("a☕", "a"), { del: 1, add: "" }); // un simbolo = un carattere
});
