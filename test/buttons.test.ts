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
    click: async (b = "left") => void calls.push(`click:${b}`), doubleClick: async () => void calls.push("dblclick"),
  }),
});

const freePort = () => new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
let port = 0;
let running: Awaited<ReturnType<typeof buildServer>>;
let devices: InstanceType<typeof DeviceStore>;
let base: Parameters<typeof buildServer>[0];

before(async () => {
  port = await freePort();
  const store = new SiteStore(join(dir, "sites.json")); await store.load();
  const settings = new SettingsStore(join(dir, "settings.json")); await settings.load();
  devices = new DeviceStore(join(dir, "devices.json"), join(dir, "local.token")); await devices.load();
  base = {
    store, settings, devices, pairings: new PairingSessions(), tlds: new TldStore(join(dir, "tlds.txt"), async () => "# v\nCOM\n"),
    port, quit: async () => {}, iconDir: join(dir, "icons"), lan: () => null, buttonSafetyMs: 150, buttonMaxMs: 600,
  };
  running = await buildServer(base);
});
after(async () => { await running.close(); await rm(dir, { recursive: true, force: true }); });

async function phone(at = port): Promise<{ ws: WebSocket; id: string }> {
  const { device, token } = await devices.addPhone("Prova");
  const ws = new WebSocket(`ws://127.0.0.1:${at}/ws`, { headers: { Origin: `http://127.0.0.1:${at}` } });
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

const send = (ws: WebSocket, m: object) => ws.send(JSON.stringify(m));
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("due telefoni sullo stesso pulsante: il rilascio di uno non lascia andare l'altro", async () => {
  calls.length = 0;
  const a = await phone();
  const b = await phone();
  send(a.ws, { type: "down", button: "left" });
  await until(() => calls.length === 1);
  send(b.ws, { type: "down", button: "left" });
  await tick(30);
  assert.deepEqual(calls, ["down:left"], "il pulsante è già giù: nessun secondo giù");
  a.ws.terminate(); // A sparisce, B tiene ancora (entro il timer di 150 ms)
  await tick(40);
  assert.deepEqual(calls, ["down:left"], "B lo tiene: nessun su");
  send(b.ws, { type: "up", button: "left" });
  await until(() => calls.includes("up:left"));
  assert.deepEqual(calls, ["down:left", "up:left"]);
  b.ws.close();
});

test("un 'su' o un clic di un telefono che non tiene il pulsante non tocca quello dell'altro", async () => {
  calls.length = 0;
  const a = await phone();
  const b = await phone();
  send(a.ws, { type: "down", button: "left" });
  await until(() => calls.length === 1);
  send(b.ws, { type: "up", button: "left" });
  send(b.ws, { type: "click", button: "left" });
  await tick(40);
  assert.deepEqual(calls, ["down:left"]);
  send(b.ws, { type: "click", button: "right" }); // l'altro pulsante è libero: il clic passa (il finto puntatore non lo registra)
  send(a.ws, { type: "up", button: "left" });
  await until(() => calls.includes("up:left"));
  a.ws.close(); b.ws.close();
});

test("timeout rinnovabile: un trascinamento attivo non si interrompe, ma il limite assoluto vale", async () => {
  calls.length = 0;
  const a = await phone();
  send(a.ws, { type: "down", button: "left" });
  await until(() => calls.includes("down:left"));
  const t0 = Date.now();
  // Muovendosi ogni 60 ms il timer di 150 ms si rinnova: oltre 400 ms il pulsante è ancora giù.
  while (Date.now() - t0 < 400) { send(a.ws, { type: "move", dx: 1, dy: 0 }); await tick(60); }
  assert.deepEqual(calls, ["down:left"], "gesto attivo: nessun rilascio");
  // Si continua: il limite assoluto (600 ms) lo rilascia comunque.
  while (!calls.includes("up:left") && Date.now() - t0 < 1500) { send(a.ws, { type: "move", dx: 1, dy: 0 }); await tick(60); }
  const at = Date.now() - t0;
  assert.ok(calls.includes("up:left"), "rilasciato dal limite assoluto");
  assert.ok(at >= 550 && at < 1100, `rilascio a ${at} ms`);
  a.ws.close();
});

test("un clic o doppio clic della stessa connessione mentre tiene premuto il pulsante è ignorato", async () => {
  calls.length = 0;
  const a = await phone();
  send(a.ws, { type: "down", button: "left" });
  await until(() => calls.includes("down:left"));
  send(a.ws, { type: "click", button: "left" });
  send(a.ws, { type: "dblclick" });
  send(a.ws, { type: "click", button: "right" }); // l'altro pulsante è libero: passa
  await until(() => calls.includes("click:right"));
  assert.deepEqual(calls, ["down:left", "click:right"]);
  send(a.ws, { type: "up", button: "left" });
  await until(() => calls.includes("up:left"));
  send(a.ws, { type: "click", button: "left" }); // rilasciato: il clic torna a funzionare
  await until(() => calls.includes("click:left"));
  a.ws.close();
});

test("un 'su' perso col socket aperto: dopo il tempo senza movimenti un nuovo clic della stessa connessione rilascia e poi clicca", async () => {
  // Server a parte: timer di sicurezza lungo (5 s), soglia "pulsante fermo" corta (200 ms al posto di 2 s).
  const p2 = await freePort();
  const srv = await buildServer({ ...base, port: p2, buttonSafetyMs: 5000, buttonMaxMs: 10000, buttonStuckMs: 200 });
  calls.length = 0;
  const a = await phone(p2);
  const b = await phone(p2);
  try {
    send(a.ws, { type: "down", button: "left" });
    await until(() => calls.includes("down:left"));
    send(a.ws, { type: "click", button: "left" }); // subito: è un trascinamento, si ignora
    await tick(120);
    send(a.ws, { type: "move", dx: 1, dy: 0 }); // il gesto è vivo: il tempo riparte
    await tick(120);
    send(a.ws, { type: "click", button: "left" });
    await tick(40);
    assert.deepEqual(calls, ["down:left"], "movimento recente: clic ancora ignorato");
    await tick(250); // fermo oltre la soglia, il "su" non è mai arrivato
    send(a.ws, { type: "click", button: "left" });
    await until(() => calls.includes("click:left"));
    assert.deepEqual(calls, ["down:left", "up:left", "click:left"], "prima rilascia, poi clicca");
    // Un altro telefono che tiene il pulsante: il rilascio della connessione ferma non lo lascia andare, il clic si ignora.
    calls.length = 0;
    send(b.ws, { type: "down", button: "left" });
    send(a.ws, { type: "down", button: "left" });
    await until(() => calls.includes("down:left"));
    await tick(250);
    send(b.ws, { type: "move", dx: 1, dy: 0 });
    send(a.ws, { type: "dblclick" });
    await tick(60);
    assert.deepEqual(calls, ["down:left"]);
    send(b.ws, { type: "up", button: "left" });
    await until(() => calls.includes("up:left"));
  } finally { a.ws.close(); b.ws.close(); await srv.close(); }
});
