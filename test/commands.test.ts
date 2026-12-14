import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../src/commands.js";

test("move: numeri obbligatori", () => {
  assert.deepEqual(parseCommand({ type: "move", dx: 3, dy: -2 }), { type: "move", dx: 3, dy: -2 });
  assert.equal(parseCommand({ type: "move", dx: "3", dy: 0 }), null);
  assert.equal(parseCommand({ type: "move", dx: NaN, dy: 0 }), null);
  assert.equal(parseCommand({ type: "move", dx: 1 }), null);
});

test("click: pulsante sinistro di default, solo left/right", () => {
  assert.deepEqual(parseCommand({ type: "click" }), { type: "click", button: "left" });
  assert.deepEqual(parseCommand({ type: "click", button: "right" }), { type: "click", button: "right" });
  assert.equal(parseCommand({ type: "click", button: "middle" }), null);
});

test("scroll: dx e dy opzionali", () => {
  assert.deepEqual(parseCommand({ type: "scroll", dy: 2.5 }), { type: "scroll", dx: 0, dy: 2.5 });
});

test("text: non vuoto e con un massimo", () => {
  assert.deepEqual(parseCommand({ type: "text", text: "perché è già" }), { type: "text", text: "perché è già" });
  assert.equal(parseCommand({ type: "text", text: "" }), null);
  assert.equal(parseCommand({ type: "text", text: "x".repeat(501) }), null);
  assert.equal(parseCommand({ type: "text" }), null);
});

test("key: solo tasti noti, niente proprietà ereditate", () => {
  assert.deepEqual(parseCommand({ type: "key", key: "Enter" }), { type: "key", key: "Enter" });
  assert.equal(parseCommand({ type: "key", key: "F13" }), null);
  assert.equal(parseCommand({ type: "key", key: "constructor" }), null);
  assert.equal(parseCommand({ type: "key", key: "__proto__" }), null);
});

test("volume: default 5, mai 0 né oltre 25", () => {
  assert.deepEqual(parseCommand({ type: "volume" }), { type: "volume", delta: 5 });
  assert.deepEqual(parseCommand({ type: "volume", delta: -5 }), { type: "volume", delta: -5 });
  assert.equal(parseCommand({ type: "volume", delta: 0 }), null);
  assert.equal(parseCommand({ type: "volume", delta: 100 }), null);
});

test("altro: scartato", () => {
  assert.equal(parseCommand(null), null);
  assert.equal(parseCommand("move"), null);
  assert.equal(parseCommand({ type: "rm -rf" }), null);
  assert.equal(parseCommand({ type: "open", id: "x" }), null);
});

test("nav: frecce e OK", () => {
  assert.deepEqual(parseCommand({ type: "nav", action: "dir", dir: "up" }), { type: "nav", action: "dir", dir: "up" });
  for (const dir of ["up", "down", "left", "right"]) assert.equal(parseCommand({ type: "nav", action: "dir", dir })?.type, "nav");
  assert.deepEqual(parseCommand({ type: "nav", action: "ok" }), { type: "nav", action: "ok" });
  assert.equal(parseCommand({ type: "nav", action: "dir", dir: "diagonale" }), null);
  assert.equal(parseCommand({ type: "nav", action: "dir" }), null);
  assert.equal(parseCommand({ type: "nav", action: "dir", dir: "__proto__" }), null);
  assert.equal(parseCommand({ type: "nav", action: "rm -rf" }), null);
  assert.deepEqual(parseCommand({ type: "nav", action: "home" }), { type: "nav", action: "home" });
});

test("media: comandi validati", async () => {
  const { parseCommand } = await import("../src/commands.js");
  assert.deepEqual(parseCommand({ type: "media", action: "playpause" }), { type: "media", action: "playpause" });
  assert.deepEqual(parseCommand({ type: "media", action: "seek", delta: -10 }), { type: "media", action: "seek", delta: -10 });
  assert.deepEqual(parseCommand({ type: "media", action: "seekto", fraction: 0.25 }), { type: "media", action: "seekto", fraction: 0.25 });
  for (const bad of [
    { type: "media" }, { type: "media", action: "reboot" }, { type: "media", action: "seek" }, { type: "media", action: "seek", delta: 0 },
    { type: "media", action: "seek", delta: 601 }, { type: "media", action: "seek", delta: "10" }, { type: "media", action: "seekto", fraction: 1.1 },
    { type: "media", action: "seekto", fraction: -0.1 }, { type: "media", action: "seekto", fraction: NaN }, { type: "media", action: ["playpause"] },
  ]) assert.equal(parseCommand(bad), null, JSON.stringify(bad));
});
