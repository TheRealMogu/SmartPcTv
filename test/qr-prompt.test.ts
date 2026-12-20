// Regressione: dopo un riavvio, con un telefono abbinato ma NON collegato, la TV deve ricevere qrPrompt=true
// (prima la regola guardava i telefoni abbinati in devices.json e il QR non compariva mai).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const dir = await mkdtemp(join(tmpdir(), "salotto-qr-"));
process.env.SALOTTO_DIR = dir;
process.env.SALOTTO_NO_CHROME = "1";
const { buildServer } = await import("../src/server.js");
const { SiteStore } = await import("../src/sites.js");
const { SettingsStore } = await import("../src/settings.js");
const { DeviceStore, PairingSessions } = await import("../src/devices.js");
const { TldStore } = await import("../src/tlds.js");

const freePort = () => new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
after(() => rm(dir, { recursive: true, force: true }));

async function start(grace: number) {
  const port = await freePort();
  const store = new SiteStore(join(dir, "sites.json")); await store.load();
  const settings = new SettingsStore(join(dir, "settings.json")); await settings.load();
  const devices = new DeviceStore(join(dir, "devices.json"), join(dir, "local.token")); await devices.load();
  const running = await buildServer({
    store, settings, devices, pairings: new PairingSessions(), tlds: new TldStore(join(dir, "tlds.txt"), async () => "# v\nCOM\n"),
    port, quit: async () => {}, iconDir: join(dir, "icons"), lan: () => null, qrGraceMs: grace,
  });
  return { port, devices, running };
}

/** Una connessione autenticata che tiene l'ultimo stato ricevuto. */
async function client(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const c = { ws, last: null as null | { qrPrompt: boolean; phoneConnected: boolean } };
  ws.on("message", (d) => { const m = JSON.parse(String(d)); if (m.type === "state") c.last = m; });
  await new Promise<void>((r) => ws.on("open", () => r()));
  ws.send(JSON.stringify({ type: "auth", token }));
  return c;
}
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("tempo scaduto"); await new Promise((r) => setTimeout(r, 20)); } };

test("riavvio con un telefono abbinato ma spento: il QR compare dopo l'attesa; si richiude quando il telefono si collega", async () => {
  // Prima esecuzione: si abbina un telefono, poi il server si spegne.
  const first = await start(0);
  const { token } = await first.devices.addPhone("Telefono");
  await first.running.close();

  // Riavvio: nessun telefono collegato.
  const s = await start(300);
  const tv = await client(s.port, s.devices.pcTokenValue());
  try {
    await until(() => tv.last !== null);
    assert.equal(tv.last!.phoneConnected, false);
    assert.equal(tv.last!.qrPrompt, false, "nei primi istanti si lascia al telefono il tempo di ricollegarsi");
    await until(() => tv.last!.qrPrompt === true, 2000);
    // Il telefono si collega: niente più QR. Si scollega: il QR torna.
    const phone = await client(s.port, token);
    await until(() => tv.last!.phoneConnected && tv.last!.qrPrompt === false);
    phone.ws.close();
    await until(() => !tv.last!.phoneConnected && tv.last!.qrPrompt === true);
  } finally {
    tv.ws.close();
    await s.running.close();
  }
});

test("primo avvio senza telefoni abbinati: QR subito, senza attesa", async () => {
  const fresh = await mkdtemp(join(tmpdir(), "salotto-qr0-"));
  const store = new SiteStore(join(fresh, "sites.json")); await store.load();
  const settings = new SettingsStore(join(fresh, "settings.json")); await settings.load();
  const devices = new DeviceStore(join(fresh, "devices.json"), join(fresh, "local.token")); await devices.load();
  const port = await freePort();
  const running = await buildServer({ store, settings, devices, pairings: new PairingSessions(), tlds: new TldStore(join(fresh, "tlds.txt"), async () => "# v\nCOM\n"), port, quit: async () => {}, iconDir: join(fresh, "icons"), lan: () => null, qrGraceMs: 60_000 });
  const tv = await client(port, devices.pcTokenValue());
  try {
    await until(() => tv.last !== null);
    assert.equal(tv.last!.qrPrompt, true);
  } finally {
    tv.ws.close();
    await running.close();
    await rm(fresh, { recursive: true, force: true });
  }
});
