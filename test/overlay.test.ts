import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

type Handler = (e: any) => void;

/** Carica lo script dell'overlay in un ambiente finto e ritorna i gestori registrati sulla finestra. */
async function load() {
  const src = (await readFile(new URL("../src/overlay-inject.js", import.meta.url), "utf8")).replace("__BINDING__", "_sTest").replace("__TV_ORIGIN__", "http://127.0.0.1:3000");
  const handlers: Array<{ type: string; fn: Handler }> = [];
  const calls: string[] = [];
  let created = 0;
  const doc = {
    addEventListener() {},
    createElement() { created++; throw new Error("l'overlay non deve costruire nulla per un evento non fidato"); },
    documentElement: {},
  };
  const win: any = {
    _sTest: (a: string) => calls.push(a),
    location: { protocol: "https:", origin: "https://sito.esempio" },
    document: doc,
    innerWidth: 1920, innerHeight: 1080, screen: { width: 1920, height: 1080 },
    addEventListener: (type: string, fn: Handler) => handlers.push({ type, fn }),
    requestAnimationFrame: (f: () => void) => f(),
    setTimeout, clearTimeout, Symbol, Object,
  };
  win.window = win;
  win.top = win;
  vm.runInNewContext(src, win);
  return { handlers, calls, created: () => created };
}

const fake = (type: string, over: Record<string, unknown> = {}) => {
  const log = { prevented: 0, stopped: 0 };
  return { e: { type, isTrusted: false, clientX: 960, clientY: 2, preventDefault: () => log.prevented++, stopImmediatePropagation: () => log.stopped++, ...over }, log };
};

test("overlay: gli eventi sintetici sono ignorati prima di ogni intercettazione e di nav()", async () => {
  const { handlers, calls, created } = await load();
  assert.ok(handlers.length >= 9, "i gestori globali ci sono");
  for (const { type, fn } of handlers) {
    const { e, log } = fake(type);
    fn(e);
    assert.equal(log.prevented, 0, `${type}: preventDefault`);
    assert.equal(log.stopped, 0, `${type}: stopImmediatePropagation`);
  }
  assert.deepEqual(calls, [], "nessuna chiamata al binding");
  assert.equal(created(), 0, "nessun elemento costruito (la pillola non compare da eventi finti)");
});

test("overlay: un mousemove sintetico sul bordo alto non apre la pillola", async () => {
  const { handlers, created } = await load();
  const mm = handlers.find((h) => h.type === "mousemove")!;
  mm.fn(fake("mousemove", { clientY: 0 }).e);
  assert.equal(created(), 0);
});

test("overlay: un evento fidato a pillola chiusa non fa nulla (non c'è un pulsante sotto)", async () => {
  const { handlers, calls } = await load();
  for (const { type, fn } of handlers.filter((h) => h.type !== "mousemove")) {
    const { e, log } = fake(type, { isTrusted: true });
    fn(e);
    assert.equal(log.prevented, 0);
  }
  assert.deepEqual(calls, []);
});
