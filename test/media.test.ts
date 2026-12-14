import { test } from "node:test";
import assert from "node:assert/strict";
import { actionExpression, changed, controlOf, fallbackKeys, mediaAction, type MediaCmd, type MediaDeps, type Snap } from "../src/media.js";

const snap = (o: Partial<Snap> = {}): Snap => ({ t: 100, d: 3000, paused: false, rate: 1, fs: false, subsOn: false, id: "a", ...o });

/** Un "sito" finto: il tag <video> risponde o no, le scorciatoie funzionano o no. */
function site(o: { jsWorks: boolean; keysWork: boolean; video?: boolean }) {
  const st = { ...snap({ paused: true }) };
  const keys: string[] = [];
  const deps: MediaDeps = {
    sleep: async () => {},
    key: async (k) => {
      keys.push(k);
      if (!o.keysWork) return;
      if (k === "k" || k === "Space") st.paused = !st.paused;
      if (k === "l") st.t += 10;
      if (k === "j") st.t -= 10;
      if (k === "f") st.fs = !st.fs;
      if (k === "c") st.subsOn = !st.subsOn;
    },
    ev: async (expr) => {
      if (o.video === false) return expr.includes("JSON.stringify") ? null : "novideo";
      if (expr.includes("JSON.stringify")) return JSON.stringify(st);
      if (!o.jsWorks) return "ok"; // il comando "parte" ma il player lo ignora
      if (expr.includes("v.paused ? v.play()")) st.paused = !st.paused;
      else if (expr.includes("v.currentTime + (10)")) st.t += 10;
      else if (expr.includes("v.currentTime + (-10)")) st.t -= 10;
      else if (expr.includes("requestFullscreen")) st.fs = !st.fs;
      else if (expr.includes("t.mode")) st.subsOn = !st.subsOn;
      else if (expr.includes("playbackRate = l[")) st.rate = 1.25;
      return "ok";
    },
  };
  return { st, keys, deps };
}

test("media: play/pausa e ±10 s via tag <video>", async () => {
  const s = site({ jsWorks: true, keysWork: false });
  assert.deepEqual(await mediaAction({ action: "playpause" }, s.deps), { ok: true });
  assert.equal(s.st.paused, false);
  assert.deepEqual(await mediaAction({ action: "seek", delta: 10 }, s.deps), { ok: true });
  assert.equal(s.st.t, 110);
  assert.deepEqual(await mediaAction({ action: "seek", delta: -10 }, s.deps), { ok: true });
  assert.equal(s.st.t, 100);
  assert.deepEqual(await mediaAction({ action: "fullscreen" }, s.deps), { ok: true });
  assert.deepEqual(s.keys, [], "se il tag risponde non si toccano i tasti");
});

test("media: se il tag <video> non risponde si usano le scorciatoie del sito", async () => {
  const s = site({ jsWorks: false, keysWork: true });
  assert.deepEqual(await mediaAction({ action: "playpause" }, s.deps), { ok: true });
  assert.equal(s.st.paused, false);
  assert.deepEqual(s.keys, ["k"]);
  assert.deepEqual(await mediaAction({ action: "seek", delta: 10 }, s.deps), { ok: true });
  assert.equal(s.st.t, 110);
  assert.deepEqual(await mediaAction({ action: "subs" }, s.deps), { ok: true });
  assert.equal(s.st.subsOn, true);
});

test("media: un sito che non risponde a niente — il controllo si dichiara non funzionante, non si finge", async () => {
  const s = site({ jsWorks: false, keysWork: false });
  assert.deepEqual(await mediaAction({ action: "playpause" }, s.deps), { ok: false, blocked: "playpause" });
  assert.deepEqual(s.keys, ["k", "Space"], "provate tutte le scorciatoie, una per volta");
  assert.deepEqual(await mediaAction({ action: "seek", delta: -10 }, s.deps), { ok: false, blocked: "seek" });
  assert.deepEqual(await mediaAction({ action: "seekto", fraction: 0.5 }, s.deps), { ok: false, blocked: "seek" });
  assert.deepEqual(await mediaAction({ action: "speed" }, s.deps), { ok: false, blocked: "speed" });
  assert.deepEqual(await mediaAction({ action: "next" }, s.deps), { ok: false, blocked: "next" });
});

test("media: nessun video nella pagina", async () => {
  const s = site({ jsWorks: true, keysWork: true, video: false });
  assert.deepEqual(await mediaAction({ action: "playpause" }, s.deps), { ok: false, novideo: true });
  assert.deepEqual(s.keys, []);
});

test("media: come si riconosce l'effetto", () => {
  assert.equal(changed({ action: "playpause" }, snap({ paused: true }), snap({ paused: false })), true);
  assert.equal(changed({ action: "playpause" }, snap(), snap()), false);
  assert.equal(changed({ action: "seek", delta: 10 }, snap({ t: 50 }), snap({ t: 60 })), true);
  assert.equal(changed({ action: "seek", delta: 10 }, snap({ t: 50 }), snap({ t: 50.25 })), false, "avanza da solo, non è un salto");
  assert.equal(changed({ action: "seekto", fraction: 0.5 }, snap({ t: 0, d: 1000 }), snap({ t: 500, d: 1000 })), true);
  assert.equal(changed({ action: "seekto", fraction: 0.5 }, snap({ t: 0, d: 1000 }), snap({ t: 3, d: 1000 })), false);
  assert.equal(changed({ action: "next" }, snap({ id: "a" }), snap({ id: "b" })), true);
  assert.equal(changed({ action: "speed" }, snap({ rate: 1 }), snap({ rate: 1.25 })), true);
});

test("media: scorciatoie e nomi dei controlli", () => {
  assert.deepEqual(fallbackKeys({ action: "playpause" }), ["k", "Space"]);
  assert.deepEqual(fallbackKeys({ action: "seek", delta: -10 }), ["j"]);
  assert.deepEqual(fallbackKeys({ action: "seek", delta: 10 }), ["l"]);
  assert.deepEqual(fallbackKeys({ action: "speed" }), []);
  assert.equal(controlOf({ action: "seekto", fraction: 0.2 }), "seek");
});

test("media: i valori numerici si limitano prima di finire nella pagina", () => {
  assert.ok(actionExpression({ action: "seek", delta: 99999 }).includes("(600)"));
  assert.ok(actionExpression({ action: "seek", delta: -99999 }).includes("(-600)"));
  assert.ok(actionExpression({ action: "seek", delta: NaN } as MediaCmd).includes("(0)"));
  assert.ok(actionExpression({ action: "seekto", fraction: 7 }).includes("* 1;"));
  assert.ok(actionExpression({ action: "seekto", fraction: "x" } as unknown as MediaCmd).includes("* 0;"));
});
