// Prove del server vero (HTTP + WebSocket) su una cartella temporanea, senza Chrome.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const dir = await mkdtemp(join(tmpdir(), "salotto-test-"));
process.env.SALOTTO_DIR = dir;
process.env.SALOTTO_NO_CHROME = "1";

const { buildServer } = await import("../src/server.js");
const { SiteStore } = await import("../src/sites.js");
const { SettingsStore } = await import("../src/settings.js");
const { DeviceStore, PairingSessions } = await import("../src/devices.js");
const { TldStore } = await import("../src/tlds.js");
const { Opener } = await import("../src/opener.js");
const { FailureLimiter } = await import("../src/settings.js");

const freePort = () =>
  new Promise<number>((res) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });

const lanIp = Object.values(networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address ?? null;

let port = 0;
let running: Awaited<ReturnType<typeof buildServer>>;
let devices: InstanceType<typeof DeviceStore>;
let pairings: InstanceType<typeof PairingSessions>;
const opened: string[] = [];
const zoomed: number[] = [];
/** Indirizzo che la scheda "mostra" (null = l'ultimo aperto): serve a simulare un link verso un altro dominio. */
let pageAt: string | null = null;

/** Server di prova su una cartella sua. `lenient`: limiti larghi, per le prove che fanno molte richieste sbagliate. */
async function startServer(base: string, lenient: boolean) {
  const p = await freePort();
  const store = new SiteStore(join(base, "sites.json"));
  await store.load();
  const settings = new SettingsStore(join(base, "settings.json"));
  await settings.load();
  const dev = new DeviceStore(join(base, "devices.json"), join(base, "local.token"));
  await dev.load();
  const pair = new PairingSessions();
  const tlds = new TldStore(join(base, "tlds.txt"), async () => "# v\nCOM\nNET\n");
  const opener = new Opener(store, { fetchPage: async () => null, discovery: () => ({ dns: async () => [], tcp: async () => false, page: async () => false }), webSearch: async () => [], tlds: () => [] }, { notice() {} }, async (u) => void opened.push(u), async (z) => void zoomed.push(z), settings, async () => pageAt ?? opened.at(-1) ?? null);
  const r = await buildServer({
    store, settings, devices: dev, pairings: pair, tlds, opener, port: p, quit: async () => {}, iconDir: join(base, "icons"),
    ...(lenient ? { limiter: new FailureLimiter(100000), globalLimiter: new FailureLimiter(100000) } : {}),
    lan: () => (lanIp ? { iface: "eth0", ip: lanIp, mac: "00:00:00:00:00:00", netmask: "255.255.255.0", broadcast: "0.0.0.0" } : null),
  });
  return { port: p, running: r, devices: dev, pairings: pair };
}

before(async () => {
  const s = await startServer(dir, true);
  port = s.port;
  running = s.running;
  devices = s.devices;
  pairings = s.pairings;
});
after(async () => {
  await running.close();
  await rm(dir, { recursive: true, force: true });
});
interface Res { status: number; body: any }
function http(method: string, path: string, o: { host?: string; origin?: string; token?: string; json?: unknown; to?: string; headers?: Record<string, string> } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const payload = o.json === undefined ? undefined : JSON.stringify(o.json);
    const headers: Record<string, string> = { Host: o.host ?? `127.0.0.1:${port}`, ...(o.headers ?? {}) };
    if (o.origin) headers.Origin = o.origin;
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    if (payload) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = String(Buffer.byteLength(payload)); }
    const req = request({ host: o.to ?? "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString();
        let body: unknown = text;
        try { body = JSON.parse(text); } catch { /* testo */ }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
}

const pcToken = () => devices.pcTokenValue();
const newPair = async (name = "iPhone di prova") => {
  const p = await http("POST", "/api/pairing", { token: pcToken() });
  assert.equal(p.status, 200);
  const code = (p.body.code as string).replace(/-/g, "");
  const r = await http("POST", "/api/pair", { json: { code, name } });
  return { p, r };
};

test("ogni rotta /api richiede il token, anche da loopback e anche quelle che non esistono", async () => {
  const routes: Array<[string, string]> = [
    ["GET", "/api/sites"], ["POST", "/api/sites"], ["PUT", "/api/sites/x"], ["DELETE", "/api/sites/x"], ["PUT", "/api/sites-order"],
    ["POST", "/api/sites/x/resolve"], ["GET", "/api/icon/x"], ["GET", "/api/settings"], ["PUT", "/api/settings"],
    ["GET", "/api/system"], ["POST", "/api/system/poweroff"], ["POST", "/api/system/suspend"], ["POST", "/api/system/quit"],
    ["POST", "/api/system/timer"], ["GET", "/api/audio"], ["POST", "/api/audio/default"],
    ["POST", "/api/nav/home"], ["POST", "/api/nav/back"], ["POST", "/api/focus"], ["POST", "/api/background/photo"], ["GET", "/api/background/photo"],
    ["POST", "/api/pairing"], ["POST", "/api/pairing/dismiss"], ["GET", "/api/devices"], ["DELETE", "/api/devices/x"], ["GET", "/api/qualunque-cosa"],
  ];
  for (const [m, p] of routes) {
    const r = await http(m, p);
    assert.equal(r.status, 401, `${m} ${p}`);
    const bad = await http(m, p, { token: "x".repeat(43) });
    assert.equal(bad.status, 401, `${m} ${p} con token sbagliato`);
  }
});

test("con il token di Questo PC le rotte rispondono", async () => {
  assert.equal((await http("GET", "/api/sites", { token: pcToken() })).status, 200);
  assert.equal((await http("GET", "/api/system", { token: pcToken() })).status, 200);
});

test("impostazioni TV: pagina servita e marcata come a navigazione propria", async () => {
  const r = await http("GET", "/tv/settings");
  assert.equal(r.status, 200);
  assert.match(String(r.body), /data-salotto-nav/);
});

test("timer di spegnimento: valori ammessi 0/30/60/90, lo stato lo riporta", async () => {
  const t = pcToken();
  assert.equal((await http("POST", "/api/system/timer", { token: t, json: { minutes: 45 } })).status, 400);
  const ok = await http("POST", "/api/system/timer", { token: t, json: { minutes: 60 } });
  assert.equal(ok.status, 200);
  assert.equal(((await http("GET", "/api/system", { token: t })).body as any).sleepTimer.minutes, 60);
  assert.equal((await http("POST", "/api/system/timer", { token: t, json: { minutes: 0 } })).status, 200);
  assert.equal(((await http("GET", "/api/system", { token: t })).body as any).sleepTimer, null);
  assert.equal((await http("POST", "/api/audio/default", { token: t, json: { id: "1; rm" } })).status, 400);
});

test("Host ed Origin estranei sono rifiutati su ogni rotta, token o no", async () => {
  for (const path of ["/api/sites", "/", "/tv", "/app/index.html"]) {
    assert.equal((await http("GET", path, { token: pcToken(), host: `evil.example:${port}` })).status, 421, `host estraneo ${path}`);
    assert.equal((await http("GET", path, { token: pcToken(), host: "127.0.0.1" })).status, 421, `host senza porta ${path}`);
    assert.equal((await http("GET", path, { token: pcToken(), origin: "https://evil.example" })).status, 403, `origin estraneo ${path}`);
    assert.equal((await http("GET", path, { token: pcToken(), origin: "null" })).status, 403, `origin null ${path}`);
  }
});

test("abbinamento locale: solo loopback + Host esatto + Origin assente o uguale", async () => {
  const ok = await http("POST", "/api/pair/local");
  assert.equal(ok.status, 200);
  assert.equal(ok.body.token, pcToken());
  assert.equal((await http("POST", "/api/pair/local", { host: `localhost:${port}` })).status, 200);
  assert.equal((await http("POST", "/api/pair/local", { origin: `http://127.0.0.1:${port}` })).status, 200);
  // una pagina web esterna
  assert.equal((await http("POST", "/api/pair/local", { origin: "https://sito-esterno.example" })).status, 403);
  assert.equal((await http("POST", "/api/pair/local", { origin: "null" })).status, 403);
  // DNS rebinding: il nome estraneo punta a 127.0.0.1 ma l'Host è il suo
  assert.equal((await http("POST", "/api/pair/local", { host: `rebind.example:${port}` })).status, 421);
  assert.equal((await http("POST", "/api/pair/local", { host: `rebind.example:${port}`, origin: `http://rebind.example:${port}` })).status, 421);
  // richiesta del browser dichiarata cross-site
  assert.equal((await http("POST", "/api/pair/local", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await http("POST", "/api/pair/local", { headers: { "Sec-Fetch-Site": "same-site" } })).status, 403);
  // GET non esiste
  assert.notEqual((await http("GET", "/api/pair/local")).status, 200);
});

test("abbinamento locale: dall'IP di rete locale NON si ottiene il token", { skip: !lanIp }, async () => {
  const r = await http("POST", "/api/pair/local", { host: `${lanIp}:${port}`, to: lanIp! });
  assert.equal(r.status, 403);
  assert.ok(!JSON.stringify(r.body).includes(pcToken()));
  // e con quell'IP le rotte chiedono comunque il token
  assert.equal((await http("GET", "/api/sites", { host: `${lanIp}:${port}`, to: lanIp! })).status, 401);
  assert.equal((await http("GET", "/api/sites", { host: `${lanIp}:${port}`, to: lanIp!, token: pcToken() })).status, 200, "il token vale ovunque, ma non si ottiene da fuori");
});

test("abbinamento telefono: QR a uso singolo, codice sbagliato rifiutato, token nuovo", async () => {
  const bad = await http("POST", "/api/pair", { json: { code: "AAAA-BBBB-CCCC-DDDD" } });
  assert.equal(bad.status, 401);
  const { p, r } = await newPair();
  assert.match(p.body.url, /#p=[A-Z2-9]{16}$/, "il codice sta nel fragment, non nella query");
  assert.ok(!/\?/.test(p.body.url));
  assert.ok(p.body.expiresAt > Date.now() + 4 * 60_000 && p.body.expiresAt <= Date.now() + 5 * 60_000 + 1000, "valido 5 minuti");
  assert.equal(r.status, 200);
  assert.ok(r.body.token.length >= 40);
  // una seconda volta con lo stesso codice non funziona
  const again = await http("POST", "/api/pair", { json: { code: p.body.code } });
  assert.equal(again.status, 401);
  // il token funziona e il dispositivo è nell'elenco con ultimo accesso
  const list = await http("GET", "/api/devices", { token: r.body.token });
  assert.equal(list.status, 200);
  const phone = list.body.find((d: any) => d.id === r.body.id);
  assert.equal(phone.name, "iPhone di prova");
  assert.ok(!JSON.stringify(list.body).includes("tokenHash"), "l'impronta non esce mai");
  assert.ok(list.body.some((d: any) => d.name === "Questo PC"));
  await http("DELETE", `/api/devices/${r.body.id}`, { token: pcToken() });
});

test("codice scaduto dopo 5 minuti", async () => {
  const s = new PairingSessions(300_000);
  const t0 = 1_000_000;
  const { code } = s.create(t0);
  assert.equal(s.consume(code, t0 + 299_999), true);
  const b = s.create(t0);
  assert.equal(s.consume(b.code, t0 + 300_000), false);
});

test("troppi codici sbagliati: blocco temporaneo, anche con il codice giusto (limiti veri)", async () => {
  const base = await mkdtemp(join(tmpdir(), "salotto-rl-"));
  const strict = await startServer(base, false);
  const saved = port;
  port = strict.port; // gli aiuti http() usano `port`
  try {
    const tok = strict.devices.pcTokenValue();
    const p = await http("POST", "/api/pairing", { token: tok });
    const code = (p.body.code as string).replace(/-/g, "");
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await http("POST", "/api/pair", { json: { code: "ZZZZ-ZZZZ-ZZZZ-ZZZZ" } })).status;
    assert.equal(last, 429);
    assert.equal((await http("POST", "/api/pair", { json: { code } })).status, 429, "durante il blocco nemmeno il codice giusto passa");
    assert.equal((await http("GET", "/api/sites", { token: tok })).status, 429, "il blocco vale per l'indirizzo, su ogni rotta");
  } finally {
    port = saved;
    await strict.running.close();
    await rm(base, { recursive: true, force: true });
  }
});

test("rimozione: il token smette di funzionare e il collegamento si chiude", async () => {
  // il blocco del test precedente vale per l'indirizzo 127.0.0.1: si prova dal limitatore fresco con un nuovo server sarebbe pesante,
  // quindi si abbina direttamente dal negozio dei dispositivi
  const { device, token } = await devices.addPhone("Telefono da togliere");
  assert.equal((await http("GET", "/api/sites", { token })).status, 200);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const closed = new Promise<number>((res) => ws.on("close", (c) => res(c)));
  await new Promise<void>((res) => ws.on("open", () => res()));
  ws.send(JSON.stringify({ type: "auth", token }));
  await new Promise<void>((res) => ws.on("message", () => res()));
  assert.equal((await http("DELETE", `/api/devices/${device.id}`, { token: pcToken() })).status, 200);
  assert.equal(await closed, 4401);
  assert.equal((await http("GET", "/api/sites", { token })).status, 401);
  assert.equal((await http("DELETE", "/api/devices/pc", { token: pcToken() })).status, 404, "Questo PC non si rimuove");
});

function wsConnect(opts: { origin?: string | null; host?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.origin !== null) headers.Origin = opts.origin ?? `http://127.0.0.1:${port}`;
  if (opts.host) headers.Host = opts.host;
  return new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
}
const nextMsg = (ws: WebSocket, type: string) =>
  new Promise<any>((res) => ws.on("message", function h(raw) { const m = JSON.parse(raw.toString()); if (m.type === type) { ws.off("message", h); res(m); } }));

test("WebSocket: senza token niente comandi, nemmeno da loopback; con token sì", async () => {
  const ws = wsConnect();
  await new Promise<void>((res) => ws.on("open", () => res()));
  ws.send(JSON.stringify({ type: "power", action: "quit" }));
  ws.send(JSON.stringify({ type: "open", id: "qualunque" }));
  const closed = await new Promise<number>((res) => { ws.on("close", (c) => res(c)); ws.send(JSON.stringify({ type: "auth", token: "sbagliato".repeat(5) })); });
  assert.equal(closed, 4401);

  const ok = wsConnect();
  const state = nextMsg(ok, "state");
  await new Promise<void>((res) => ok.on("open", () => res()));
  ok.send(JSON.stringify({ type: "auth", token: pcToken() }));
  const s = await state;
  assert.equal(typeof s.pairedPhones, "number");
  assert.equal(typeof s.qrPrompt, "boolean");
  ok.close();
});

test("WebSocket: Origin e Host estranei rifiutati", async () => {
  for (const o of [{ origin: "https://evil.example" }, { origin: null as null }, { host: `evil.example:${port}` }]) {
    const ws = wsConnect(o);
    const outcome = await new Promise<string>((res) => {
      ws.on("open", () => res("aperto"));
      ws.on("error", () => res("rifiutato"));
      ws.on("unexpected-response", () => res("rifiutato"));
    });
    // senza Origin da loopback è uno script locale: si apre ma serve comunque il token (test sopra)
    if (o.origin === null) assert.equal(outcome, "aperto");
    else assert.equal(outcome, "rifiutato", JSON.stringify(o));
    ws.terminate();
  }
});

test("WebSocket: comando 'open' di un sito e 'power' richiedono di essere autenticati; open usa l'id", async () => {
  const ws = wsConnect();
  const state = nextMsg(ws, "state");
  await new Promise<void>((res) => ws.on("open", () => res()));
  ws.send(JSON.stringify({ type: "auth", token: pcToken() }));
  const s = await state;
  opened.length = 0;
  ws.send(JSON.stringify({ type: "open", id: s.sites[0].id }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(opened.length, 1);
  assert.match(opened[0]!, /^https:\/\//);
  ws.close();
});

test("file privati: devices.json e local.token 0600, cartella 0700", async () => {
  for (const f of ["devices.json", "local.token"]) assert.equal((await stat(join(dir, f))).mode & 0o777, 0o600, f);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  const raw = await readFile(join(dir, "devices.json"), "utf8");
  assert.ok(!raw.includes(pcToken()), "nel file c'è solo l'impronta del token");
});

test("la richiesta di abbinamento locale non finisce in nessun log del processo", async () => {
  // il token non compare mai in console: nessun console.* nel codice lo stampa
  const src = (await Promise.all(["server.ts", "devices.ts", "main.ts"].map((f) => readFile(new URL(`../src/${f}`, import.meta.url), "utf8")))).join("\n");
  assert.ok(!/console\.(log|error|warn)\([^)]*token/i.test(src));
});

test("riavvio del server: il telefono abbinato resta valido; secondo telefono; rimozione dell'ultimo", async () => {
  const { token, device } = await devices.addPhone("Primo");
  const d2 = new DeviceStore(join(dir, "devices.json"), join(dir, "local.token"));
  await d2.load();
  assert.equal(d2.verify(token)?.id, device.id, "dopo il riavvio il token vale ancora");
  assert.equal(d2.verify(pcToken())?.kind, "pc", "e anche Questo PC");
  assert.equal(d2.qrPrompt(1), false, "con un telefono collegato il QR non compare da solo");
  assert.equal(d2.qrPrompt(0), true, "abbinato ma non collegato: il QR compare");
  const second = await d2.addPhone("Secondo");
  assert.equal(d2.phones().length >= 2, true);
  assert.equal(d2.verify(second.token)?.name, "Secondo");
  for (const p of d2.phones()) await d2.remove(p.id);
  assert.equal(d2.phones().length, 0);
  assert.equal(d2.qrPrompt(0), true, "tolto l'ultimo, il QR può ricomparire");
  await d2.dismissQr();
  assert.equal(d2.qrPrompt(0), false, "chiuso: non riappare");
  const d3 = new DeviceStore(join(dir, "devices.json"), join(dir, "local.token"));
  await d3.load();
  assert.equal(d3.qrPrompt(0), true, "dopo un riavvio, senza telefoni, il QR ricompare (la chiusura vale solo per questa esecuzione)");
  await d3.dismissQr();
  assert.equal(d3.qrPrompt(0), false);
  await d3.addPhone("Nuovo");
  await d3.remove(d3.phones()[0]!.id);
  assert.equal(d3.qrPrompt(0), true, "lo stato è cambiato: si riparte");
});

test("telefono abbinato ma offline: il QR compare (regola sui telefoni collegati, non su quelli abbinati)", async () => {
  const { device } = await devices.addPhone("Offline");
  assert.equal(devices.qrPrompt(0), true);
  assert.equal(running.ctx.isOnline(device.id), false);
  await devices.remove(device.id);
});

test("vecchio codice unico: migra come telefono già abbinato, poi il file sparisce", async () => {
  const d = await mkdtemp(join(tmpdir(), "salotto-mig-"));
  try {
    const s = new DeviceStore(join(d, "devices.json"), join(d, "local.token"));
    await s.load({ code: "ABCDEFGHJKLMNPQRSTUV", wasPaired: true });
    assert.equal(s.verify("ABCDEFGHJKLMNPQRSTUV")?.kind, "phone");
    assert.equal(s.qrPrompt(1), false);
    const fresh = new DeviceStore(join(d, "f.json"), join(d, "f.token"));
    await fresh.load({ code: "ABCDEFGHJKLMNPQRSTUV", wasPaired: false });
    assert.equal(fresh.verify("ABCDEFGHJKLMNPQRSTUV"), null, "mai abbinato: il vecchio codice non vale");
    assert.equal(fresh.qrPrompt(0), true, "primo avvio: il QR compare da solo");
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});

test("devices.json rovinato o con voci non valide: nessuno resta autorizzato per sbaglio", async () => {
  const d = await mkdtemp(join(tmpdir(), "salotto-bad-"));
  try {
    await writeFile(join(d, "devices.json"), "{non è json");
    const s = new DeviceStore(join(d, "devices.json"), join(d, "local.token"));
    await s.load();
    assert.equal(s.phones().length, 0);
    await writeFile(join(d, "devices.json"), JSON.stringify({ devices: [{ id: "a", name: "x", kind: "root", tokenHash: "zz" }, 5, null] }));
    const s2 = new DeviceStore(join(d, "devices.json"), join(d, "local2.token"));
    await s2.load();
    assert.equal(s2.list().length, 1, "solo Questo PC");
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});

test("/app (impostazioni sul PC) e /tv si servono; nessun codice nelle pagine", async () => {
  for (const p of ["/app", "/app/", "/", "/tv"]) {
    const r = await http("GET", p);
    assert.equal(r.status, 200, p);
    assert.ok(!String(r.body).includes(pcToken()));
  }
});

test("zoom: il modulo accetta solo 100-200 a scatti; vale per il dominio del sito; partenza 150", async () => {
  const sites = (await http("GET", "/api/sites", { token: pcToken() })).body as Array<{ id: string }>;
  const id = sites[0]!.id;
  for (const bad of [110, 250, 0, "150", null, 150.5]) {
    const r = await http("PUT", `/api/sites/${id}`, { token: pcToken(), json: { zoom: bad } });
    assert.equal(r.status, 400, String(bad));
  }
  assert.equal((await http("GET", `/api/sites/${id}`, { token: pcToken() })).body.zoom, 150, "livello di partenza");
  const ok = await http("PUT", `/api/sites/${id}`, { token: pcToken(), json: { zoom: 175 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.zoom, 175);
  assert.equal((await http("GET", `/api/sites/${id}`, { token: pcToken() })).body.zoom, 175);
  assert.equal((await http("GET", `/api/sites/${sites[1]!.id}`, { token: pcToken() })).body.zoom, 150);
  assert.equal((await http("PUT", `/api/sites/${id}`, { token: pcToken(), json: { zoom: 150 } })).body.zoom, 150);
});

test("WebSocket: apertura sito → zoom di partenza; + e − cambiano lo zoom del dominio; Home torna al 100%", async () => {
  const ws = wsConnect();
  const msgs: any[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(String(d))));
  await new Promise<void>((res) => ws.on("open", () => res()));
  ws.send(JSON.stringify({ type: "auth", token: pcToken() }));
  const wait = async (f: () => boolean) => { for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(f(), "atteso"); };
  await wait(() => msgs.some((m) => m.type === "state"));
  const sites = msgs.find((m) => m.type === "state").sites as Array<{ id: string }>;
  const lastState = () => [...msgs].reverse().find((m) => m.type === "state");
  const results = () => msgs.filter((m) => m.type === "result" && m.cmd === "zoom");

  ws.send(JSON.stringify({ type: "nav", action: "home" })); // un'altra prova può aver lasciato un sito aperto
  await wait(() => lastState().currentSiteId === null);
  ws.send(JSON.stringify({ type: "zoom", dir: 1 }));
  await wait(() => results().length === 1);
  assert.equal(results()[0].ok, false, "sulla home lo zoom non fa nulla");

  ws.send(JSON.stringify({ type: "open", id: sites[1]!.id }));
  await wait(() => lastState().currentSiteId === sites[1]!.id);
  assert.equal(lastState().currentZoom, 150);
  assert.equal(zoomed.at(-1), 150);
  ws.send(JSON.stringify({ type: "zoom", dir: 1 }));
  await wait(() => lastState().currentZoom === 175);
  ws.send(JSON.stringify({ type: "zoom", dir: "tanto" }));
  ws.send(JSON.stringify({ type: "zoom", dir: 5 }));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(lastState().currentZoom, 175, "valori strani ignorati");
  assert.equal(zoomed.at(-1), 175);
  const site1 = (await http("GET", `/api/sites/${sites[1]!.id}`, { token: pcToken() })).body;
  assert.equal(site1.zoom, 175, "ricordato per il dominio");
  assert.equal(lastState().zoom.sites, 1);

  // Un link porta su un altro dominio: + e − valgono per quello, il primo non cambia.
  pageAt = "https://altro-dominio.example/pagina";
  ws.send(JSON.stringify({ type: "zoom", dir: -1 }));
  await wait(() => lastState().currentZoom === 125);
  pageAt = null;
  assert.equal((await http("GET", `/api/sites/${sites[1]!.id}`, { token: pcToken() })).body.zoom, 175);

  ws.send(JSON.stringify({ type: "nav", action: "home" }));
  await wait(() => lastState().currentSiteId === null);
  assert.equal(lastState().currentZoom, 100);
  assert.equal(zoomed.at(-1), 100);

  // Riaperto: torna il livello ricordato.
  ws.send(JSON.stringify({ type: "open", id: sites[1]!.id }));
  await wait(() => lastState().currentSiteId === sites[1]!.id && lastState().currentZoom === 175);
  assert.equal(zoomed.at(-1), 175);

  // Impostazioni TV: livello di partenza e azzeramento (riapplicati alla pagina aperta).
  for (const bad of [110, "125", null, 300]) assert.equal((await http("PUT", "/api/settings", { token: pcToken(), json: { zoomStart: bad } })).status, 400, String(bad));
  assert.equal((await http("PUT", "/api/settings", { token: pcToken(), json: { zoomStart: 125 } })).status, 200);
  await wait(() => lastState().zoom.start === 125);
  assert.equal(lastState().currentZoom, 175, "il dominio con uno zoom proprio resta com'è");
  assert.equal((await http("POST", "/api/settings/zoom-reset", { token: pcToken() })).status, 200);
  await wait(() => lastState().currentZoom === 125 && lastState().zoom.sites === 0);
  assert.equal(zoomed.at(-1), 125);
  await http("PUT", "/api/settings", { token: pcToken(), json: { zoomStart: 150 } });
  ws.send(JSON.stringify({ type: "nav", action: "home" }));
  await wait(() => lastState().currentSiteId === null);
  ws.close();
});

// ---------------------------------------------------------------- audit sicurezza

/** Richiesta con corpo grezzo (la `http` sopra manda solo JSON). */
function rawPost(path: string, body: Buffer, type: string, token = pcToken()): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { Host: `127.0.0.1:${port}`, "Content-Type": type, "Content-Length": String(body.length), Authorization: `Bearer ${token}` } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let b: unknown = text;
        try { b = JSON.parse(text); } catch { /* testo */ }
        resolve({ status: res.statusCode ?? 0, body: b });
      });
    });
    req.on("error", (e) => (e as NodeJS.ErrnoException).code === "ECONNRESET" || (e as NodeJS.ErrnoException).code === "EPIPE" ? resolve({ status: 413, body: "chiusa" }) : reject(e));
    req.end(body);
  });
}

test("sicurezza: indirizzi dei siti solo http(s), senza credenziali, a ogni creazione e modifica", async () => {
  const bad = ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "file:///etc/passwd", "chrome://settings", "chrome-extension://abc/x.html", "data:text/html,<script>alert(1)</script>", "ftp://sito.it/x", "https://utente:segreto@sito.it", "http://:pw@sito.it", "blob:https://sito.it/x", "view-source:https://sito.it", "about:blank", "https://" + "a".repeat(3000) + ".it"];
  for (const url of bad) {
    const r = await http("POST", "/api/sites", { token: pcToken(), json: { name: "X", url } });
    assert.equal(r.status, 400, url.slice(0, 40));
  }
  const ok = await http("POST", "/api/sites", { token: pcToken(), json: { name: "Prova", url: "sito-di-prova.it", fallbackUrls: ["javascript:alert(1)", "https://ok.example.it"], referencePages: ["file:///x"] } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.url, "https://sito-di-prova.it");
  assert.deepEqual(ok.body.fallbackUrls, ["https://ok.example.it"], "gli indirizzi sbagliati nelle liste si scartano");
  assert.deepEqual(ok.body.referencePages, []);
  for (const url of bad.slice(0, 6)) assert.equal((await http("PUT", `/api/sites/${ok.body.id}`, { token: pcToken(), json: { url } })).status, 400, url);
  assert.equal((await http("DELETE", `/api/sites/${ok.body.id}`, { token: pcToken() })).status, 200);
});

test("sicurezza: intestazioni su ogni risposta e CSP restrittiva sulle pagine", async () => {
  for (const path of ["/tv", "/app", "/"]) {
    const r = await rawGet(path);
    assert.equal(r.status, 200, path);
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["referrer-policy"], "no-referrer");
    assert.equal(r.headers["x-frame-options"], "DENY");
    const csp = String(r.headers["content-security-policy"]);
    for (const part of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'"]) assert.ok(csp.includes(part), `${path}: ${part}`);
    assert.ok(!/unsafe-inline[^;]*;[^]*script-src/.test(csp) && !/script-src[^;]*unsafe/.test(csp), "niente script inline");
    assert.ok(!/\*/.test(csp), "nessun carattere jolly");
    assert.ok(csp.includes(`ws://127.0.0.1:${port}`));
  }
  const api = await http("GET", "/api/sites", { token: pcToken() });
  assert.equal(api.status, 200);
  const e = await rawGet("/api/inesistente");
  assert.equal(e.headers["x-content-type-options"], "nosniff", "anche sugli errori");
  const js = await rawGet("/app/js/main.js");
  assert.equal(js.headers["x-content-type-options"], "nosniff");
  assert.equal(js.headers["content-security-policy"], undefined, "la CSP serve sulle pagine, non sui file");
});

function rawGet(path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("sicurezza: le risposte API non si mettono in cache", async () => {
  const r = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/sites", headers: { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${pcToken()}` } }, (res) => { res.resume(); res.on("end", () => resolve(res.headers)); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(r["cache-control"], "no-store");
});

test("sicurezza: corpo JSON enorme rifiutato (limite 64 KB), foto di sfondo solo JPEG fino a 8 MB", async () => {
  const big = Buffer.from(JSON.stringify({ name: "x".repeat(200_000), url: "https://a.example.it" }));
  const r = await rawPost("/api/sites", big, "application/json");
  assert.ok(r.status === 413 || r.status === 400, `status ${r.status}`);
  const sites = (await http("GET", "/api/sites", { token: pcToken() })).body as unknown[];
  assert.ok(sites.length > 0);
  // Non è un JPEG: né il Content-Type giusto con byte sbagliati, né un PNG, né un tipo diverso.
  assert.equal((await rawPost("/api/background/photo", Buffer.from("non sono un'immagine"), "image/jpeg")).status, 400);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
  assert.equal((await rawPost("/api/background/photo", png, "image/jpeg")).status, 400);
  const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
  assert.notEqual((await rawPost("/api/background/photo", svg, "image/svg+xml")).status, 200);
  // Oltre 8 MB
  const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(8 * 1024 * 1024 + 10)]);
  const h = await rawPost("/api/background/photo", huge, "image/jpeg");
  assert.equal(h.status, 413);
  // Senza token non si carica nulla
  assert.equal((await rawPost("/api/background/photo", Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg", "sbagliato")).status, 401);
});

test("sicurezza: file di configurazione 0600 e cartella 0700 (sites.json, settings.json)", async () => {
  await http("PUT", "/api/settings", { token: pcToken(), json: { sensitivity: 6 } });
  for (const f of ["sites.json", "settings.json", "devices.json", "local.token"]) assert.equal((await stat(join(dir, f))).mode & 0o777, 0o600, f);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
});

test("sicurezza: il token non compare in nessuna risposta di errore né nelle intestazioni", async () => {
  const tok = pcToken();
  const r = await http("GET", "/api/non-esiste", { token: tok });
  assert.ok(!JSON.stringify(r.body).includes(tok));
  const wrong = await http("GET", "/api/sites", { token: "x".repeat(43) });
  assert.equal(wrong.status, 401);
  assert.ok(!JSON.stringify(wrong.body).includes("x".repeat(43)));
});

test("sicurezza: il socket di ascolto è su 127.0.0.1, non su tutte le interfacce", () => {
  const a = running.app.server.address() as { address: string; port: number };
  assert.equal(a.address, "127.0.0.1");
  assert.equal(a.port, port);
});

test("regressione QR: \"Questo PC\" non è un telefono — con il solo PC abbinato il QR parte, il conteggio è 0", async () => {
  for (const p of devices.phones()) await devices.remove(p.id);
  // "Questo PC" c'è e ha fatto l'abbinamento locale
  assert.ok(devices.list().some((d) => d.kind === "pc"));
  assert.equal(devices.phones().length, 0);
  assert.equal(devices.qrPrompt(0), true);
  const ws = wsConnect();
  const msgs: any[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(String(d))));
  await new Promise<void>((res) => ws.on("open", () => res()));
  ws.send(JSON.stringify({ type: "auth", token: pcToken() }));
  for (let i = 0; i < 60 && !msgs.some((m) => m.type === "state"); i++) await new Promise((r) => setTimeout(r, 25));
  const st = [...msgs].reverse().find((m) => m.type === "state");
  assert.equal(st.pairedPhones, 0, "il PC collegato non conta");
  assert.equal(st.phoneConnected, false);
  assert.equal(st.qrPrompt, true);
  // Il QR si può sempre generare dal pulsante, anche con telefoni abbinati
  const ph = await devices.addPhone("Telefono di prova");
  assert.equal((await http("POST", "/api/pairing", { token: pcToken() })).status, 200);
  await devices.remove(ph.device.id);
  ws.close();
});

test("telecomando: al telefono non arriva nulla del contesto della pagina, solo la larghezza dello schermo", async () => {
  const { r } = await newPair("Telefono pagina");
  assert.equal(r.status, 200);
  const phone = wsConnect();
  const pc = wsConnect();
  const gotPhone: any[] = [];
  const gotPc: any[] = [];
  phone.on("message", (d) => gotPhone.push(JSON.parse(String(d))));
  pc.on("message", (d) => gotPc.push(JSON.parse(String(d))));
  await Promise.all([phone, pc].map((w) => new Promise<void>((res) => w.on("open", () => res()))));
  phone.send(JSON.stringify({ type: "auth", token: r.body.token }));
  pc.send(JSON.stringify({ type: "auth", token: pcToken() }));
  for (let i = 0; i < 80 && !gotPhone.some((m) => m.type === "state"); i++) await new Promise((x) => setTimeout(x, 25));
  const st = gotPhone.find((m) => m.type === "state");
  assert.equal(st.screenWidth, 1920, "larghezza predefinita finché Chrome non risponde");
  assert.ok(!("quickKeys" in st.settings));
  await new Promise((x) => setTimeout(x, 500));
  for (const m of [...gotPhone, ...gotPc]) assert.notEqual(m.type, "page");
  // un comando media senza Chrome non fa danni e risponde
  phone.send(JSON.stringify({ type: "media", action: "playpause" }));
  for (let i = 0; i < 80 && !gotPhone.some((m) => m.type === "result" && m.cmd === "media"); i++) await new Promise((x) => setTimeout(x, 25));
  assert.ok(gotPhone.some((m) => m.type === "result" && m.cmd === "media"));
  phone.close();
  pc.close();
  await http("DELETE", `/api/devices/${r.body.id ?? ""}`, { token: pcToken() }).catch(() => {});
});
