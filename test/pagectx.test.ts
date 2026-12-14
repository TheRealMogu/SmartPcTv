import { test } from "node:test";
import assert from "node:assert/strict";
import { CARDS_MIN, inPlayer, parseProbe, probeExpression, readProbe, type Probe, type VideoProbe } from "../src/pagectx.js";

const video = (o: Partial<VideoProbe> = {}): VideoProbe => ({ playing: true, muted: false, area: 0.8, ...o });
const probe = (o: Partial<Probe> = {}): Probe => ({ video: null, fullscreen: false, editing: false, cards: 0, selfNav: false, sw: 1920, ...o });

test("le frecce sono del player: video in riproduzione o a schermo intero", () => {
  assert.equal(inPlayer(probe()), false);
  assert.equal(inPlayer(probe({ video: video() })), true);
  assert.equal(inPlayer(probe({ video: video(), cards: 20 })), true, "consigliati accanto al video: comanda il video");
  assert.equal(inPlayer(probe({ video: video({ playing: false }) })), false, "in pausa nella pagina: ci si sposta tra i pulsanti");
  assert.equal(inPlayer(probe({ video: video({ playing: false }), fullscreen: true })), true, "a schermo intero anche in pausa");
  assert.equal(inPlayer(probe({ fullscreen: true })), true, "player in un riquadro esterno a schermo intero");
});

test("le anteprime non rubano le frecce: video piccolo, o muto in una pagina piena di card", () => {
  assert.equal(inPlayer(probe({ video: video({ area: 0.1 }) })), false);
  assert.equal(inPlayer(probe({ video: video({ muted: true }), cards: CARDS_MIN })), false);
  assert.equal(inPlayer(probe({ video: video({ muted: true }), cards: CARDS_MIN - 1 })), true, "muto ma senza catalogo: è il film");
});

test("lettura non attendibile: si validano forma e limiti", async () => {
  for (const bad of [undefined, null, 3, "", "{", "null", "[", '"x"']) assert.equal(parseProbe(bad), null, String(bad));
  assert.deepEqual(parseProbe("{}"), probe());
  assert.deepEqual(parseProbe(JSON.stringify({ video: { playing: 1, muted: "sì", area: 9 }, fullscreen: "x", editing: 1, cards: -4.5, selfNav: {}, sw: 1e9 })), probe({ video: { playing: false, muted: false, area: 1 }, sw: 16384 }));
  assert.equal(await readProbe(async () => { throw new Error("Chrome chiuso"); }), null);
});

test("l'espressione di lettura è JavaScript valido e non scrive nella pagina", () => {
  const e = probeExpression("http://127.0.0.1:3000");
  assert.doesNotThrow(() => new Function(`return ${e}`));
  assert.ok(!/\.(append|remove|setAttribute|click|focus|scrollTo|scrollBy)\(/.test(e));
});
