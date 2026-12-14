// public/app/js/net.js: on() restituisce un off che toglie davvero l'ascoltatore; sendWait non ne lascia in giro.
import { test } from "node:test";
import assert from "node:assert/strict";

// Il modulo vive nel browser: si danno solo i pezzi che tocca all'importazione.
const g = globalThis as any;
g.location = { hostname: "192.0.2.10", host: "192.0.2.10:3000", protocol: "http:", hash: "" };
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
g.document = { getElementById: () => ({ hidden: true }), addEventListener() {}, visibilityState: "visible" };
g.addEventListener = () => {};
g.matchMedia = () => ({ matches: false });

// @ts-ignore: modulo del browser, senza dichiarazioni di tipo
const net: any = await import("../public/app/js/net.js");

test("on(): dopo off() il callback non viene più chiamato", () => {
  let n = 0;
  const off = net.on("prova", () => void n++);
  net.bus.dispatchEvent(new CustomEvent("prova", { detail: 1 }));
  assert.equal(n, 1);
  off();
  net.bus.dispatchEvent(new CustomEvent("prova", { detail: 2 }));
  assert.equal(n, 1);
  off(); // ripetere off() non fa danni
});

test("on(): il callback riceve il detail, e due ascoltatori si tolgono separatamente", () => {
  const got: string[] = [];
  const offA = net.on("due", (d: string) => got.push("a" + d));
  const offB = net.on("due", (d: string) => got.push("b" + d));
  net.bus.dispatchEvent(new CustomEvent("due", { detail: "1" }));
  offA();
  net.bus.dispatchEvent(new CustomEvent("due", { detail: "2" }));
  offB();
  net.bus.dispatchEvent(new CustomEvent("due", { detail: "3" }));
  assert.deepEqual(got, ["a1", "b1", "b2"]);
});

test("sendWait(): non lascia ascoltatori anche quando non c'è collegamento", async () => {
  let added = 0, removed = 0;
  const add = net.bus.addEventListener.bind(net.bus);
  const rem = net.bus.removeEventListener.bind(net.bus);
  net.bus.addEventListener = ((...a: any[]) => { added++; return (add as any)(...a); }) as any;
  net.bus.removeEventListener = ((...a: any[]) => { removed++; return (rem as any)(...a); }) as any;
  try {
    for (let i = 0; i < 20; i++) assert.deepEqual(await net.sendWait({ type: "volume" }), { ok: false });
  } finally {
    net.bus.addEventListener = add;
    net.bus.removeEventListener = rem;
  }
  assert.equal(added, 20);
  assert.equal(removed, 20, "ogni ascoltatore aggiunto è stato tolto");
});
