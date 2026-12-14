// Pulsanti virtuali: se il telefono sparisce tra "giù" e "su", il pulsante va rilasciato.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const dir = await mkdtemp(join(tmpdir(), "salotto-btn-"));
process.env.SALOTTO_DIR = dir;
process.env.SALOTTO_NO_CHROME = "1";

const { buildServer } = await import("../src/server.js");
const { usePlatform } = await import("../src/platform/index.js");
const { linux } = await import("../src/platform/linux.js");
const { SiteStore } = await import("../src/sites.js");
const { SettingsStore } = await import("../src/settings.js");
const { DeviceStore, PairingSessions } = await import("../src/devices.js");
const { TldStore } = await import("../src/tlds.js");

const calls: string[] = [];
usePlatform({
  ...linux,
  createPointer: () => ({
    move() {}, scroll() {}, close() {},
    down: (b = "left") => void calls.push(`down:${b}`),
    up: (b = "left") => void calls.push(`up:${b}`),
    click: async () => {}, doubleClick: async () => {},
  }),
});

const freePort = () => new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
let port = 0;
let running: Awaited<ReturnType<typeof buildServer>>;
let devices: InstanceType<typeof DeviceStore>;

before(async () => {
  port = await freePort();
  const store = new SiteStore(join(dir, "sites.json")); await store.load();
  const settings = new SettingsStore(join(dir, "settings.json")); await settings.load();
  devices = new DeviceStore(join(dir, "devices.json"), join(dir, "local.token")); await devices.load();
  running = await buildServer({
    store, settings, devices, pairings: new PairingSessions(), tlds: new TldStore(join(dir, "tlds.txt"), async () => "# v\nCOM\n"),
    port, quit: async () => {}, iconDir: join(dir, "icons"), lan: () => null, buttonSafetyMs: 150,
  });
});
after(async () => { await running.close(); await rm(dir, { recursive: true, force: true }); });

async function phone(): Promise<{ ws: WebSocket; id: string }> {
  const { device, token } = await devices.addPhone("Prova");
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  await new Promise<void>((res) => ws.on("open", () => res()));
  const ready = new Promise<void>((res) => ws.on("message", () => res()));
  ws.send(JSON.stringify({ type: "auth", token }));
  await ready;
  return { ws, id: device.id };
}
const until = async (f: () => boolean, ms = 2000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("tempo scaduto"); await new Promise((r) => setTimeout(r, 10)); } };

test("socket interrotto tra giù e su: il pulsante viene rilasciato", async () => {
  calls.length = 0;
  const { ws } = await phone();
  ws.send(JSON.stringify({ type: "down", button: "left" }));
  await until(() => calls.includes("down:left"));
  ws.terminate();
  await until(() => calls.includes("up:left"));
  assert.deepEqual(calls, ["down:left", "up:left"]);
});

test("giù e su normali: nessun rilascio in più, nemmeno dopo il timeout", async () => {
  calls.length = 0;
  const { ws } = await phone();
  ws.send(JSON.stringify({ type: "down", button: "right" }));
  ws.send(JSON.stringify({ type: "up", button: "right" }));
  await until(() => calls.length === 2);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(calls, ["down:right", "up:right"]);
  ws.close();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(calls, ["down:right", "up:right"]);
});

test("revoca del dispositivo: il pulsante tenuto giù viene rilasciato", async () => {
  calls.length = 0;
  const { ws, id } = await phone();
  ws.send(JSON.stringify({ type: "down", button: "left" }));
  await until(() => calls.includes("down:left"));
  running.ctx.kickDevice(id);
  await until(() => calls.includes("up:left"));
  assert.equal(calls.filter((c) => c === "up:left").length, 1);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.filter((c) => c === "up:left").length, 1, "rilascio una volta sola");
});

test("timeout di sicurezza: un pulsante dimenticato si rilascia da solo", async () => {
  calls.length = 0;
  const { ws } = await phone();
  ws.send(JSON.stringify({ type: "down", button: "left" }));
  await until(() => calls.includes("down:left"));
  await until(() => calls.includes("up:left"));
  ws.close();
});

test("errore di Chrome: arriva nello stato mandato ai client", async () => {
  const { ws } = await phone();
  const got = new Promise<any>((res) => ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "state" && m.chromeError) res(m); }));
  running.ctx.setChromeError("Chrome non verificato: prova");
  assert.equal((await got).chromeError, "Chrome non verificato: prova");
  running.ctx.setChromeError(null);
  ws.close();
});
