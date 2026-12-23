import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../src/commands.js";
import { onlyOn } from "./helpers.js";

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

// --- limiti dello scroll
import { clampScroll, MAX_SCROLL } from "../src/platform/types.js";
import { Pointer as LinuxPointer } from "../src/input.js";
import { ScriptPointer } from "../src/platform/script-pointer.js";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { EventEmitter } from "node:events";

test("scroll: parseCommand limita dx e dy", () => {
  assert.deepEqual(parseCommand({ type: "scroll", dx: 1e9, dy: -1e9 }), { type: "scroll", dx: MAX_SCROLL, dy: -MAX_SCROLL });
  assert.deepEqual(parseCommand({ type: "scroll", dy: 3.5 }), { type: "scroll", dx: 0, dy: 3.5 });
  assert.equal(parseCommand({ type: "scroll", dx: Infinity }), null);
  assert.equal(parseCommand({ type: "scroll", dx: NaN }), null);
  assert.equal(clampScroll(NaN), 0);
});

test("scroll: Pointer e ScriptPointer limitano anche chi li chiama senza passare da parseCommand", () => {
  const lines: string[] = [];
  const fake = () => {
    const p = new EventEmitter() as any;
    p.stdin = Object.assign(new EventEmitter(), { writable: true, write: (l: string) => void lines.push(l.trim()), end() {} });
    p.stderr = new EventEmitter();
    p.exitCode = null;
    p.killed = false;
    return p;
  };
  const sp = new ScriptPointer("x", [], fake);
  sp.scroll(1e12, -1e12);
  sp.scroll(Infinity, NaN);
  assert.deepEqual(lines, [`w ${MAX_SCROLL} ${-MAX_SCROLL}`]);
  // Linux: stesso limite (si prova il calcolo senza avviare il ponte vero)
  const sent: string[] = [];
  const lp = new LinuxPointer() as any;
  lp.send = (l: string) => void sent.push(l);
  lp.scroll(1e12, 1e12);
  assert.deepEqual(sent, [`2 8 ${-MAX_SCROLL} 2 6 ${MAX_SCROLL} 0 0 0`]);
});

test("uinput-bridge.py: un valore fuori intervallo non ferma il processo", { skip: onlyOn(["linux"], "il ponte uinput esiste solo su Linux") }, () => {
  // Un piccolo ricevitore su socket unix a datagrammi (Node non li sa fare) fa da ydotoold.
  const py = `
import os, socket, subprocess, sys, tempfile
d = tempfile.mkdtemp()
path = os.path.join(d, "y.sock")
srv = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM); srv.bind(path); srv.settimeout(1)
p = subprocess.run(["python3", "-I", sys.argv[1]], input="2 8 99999999999\\n2 8 -3 0 0 0\\n", text=True, capture_output=True, env={**os.environ, "YDOTOOL_SOCKET": path})
n = 0
try:
    while True:
        srv.recv(64); n += 1
except socket.timeout:
    pass
print(p.returncode, n, "uinput-bridge" in p.stderr)
`;
  const r = spawnSync("python3", ["-I", "-c", py, join(process.cwd(), "scripts", "uinput-bridge.py")], { encoding: "utf8" });
  assert.equal(r.stdout.trim(), "0 2 True", r.stderr);
});
