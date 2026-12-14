// Identità del Chrome sulla porta di debug, contro un finto server DevTools che si comporta come Chrome vero:
// Browser.getBrowserCommandLine fallisce (Chrome lo ammette solo con --enable-automation, che non usiamo) e
// DevToolsActivePort c'è solo nel profilo del Chrome "nostro".
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { parseActivePort, quitChrome, resolveProfile, sameBrowser, verifyBrowser, type BrowserSite } from "../src/chrome.js";

interface Fake { port: number; id: string; methods: string[]; closed: boolean; stop: () => Promise<void> }

async function fakeChrome(id: string): Promise<Fake> {
  const methods: string[] = [];
  const f = { methods, closed: false } as Fake;
  const http: Server = createServer((req, res) => {
    if (req.url === "/json/version") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ Browser: "Chrome/0", webSocketDebuggerUrl: `ws://127.0.0.1:${f.port}/devtools/browser/${id}` }));
    } else res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ server: http });
  wss.on("connection", (ws) =>
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString()) as { id: number; method: string };
      methods.push(m.method);
      if (m.method === "Browser.getBrowserCommandLine") ws.send(JSON.stringify({ id: m.id, error: { code: -32000, message: "Command line is only available with --enable-automation" } }));
      else if (m.method === "Browser.close") { f.closed = true; ws.close(); }
      else ws.send(JSON.stringify({ id: m.id, result: {} }));
    }),
  );
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  f.port = (http.address() as { port: number }).port;
  f.id = id;
  f.stop = () => new Promise((r) => { for (const c of wss.clients) c.terminate(); http.close(() => r()); http.closeAllConnections?.(); });
  return f;
}

async function setup() {
  const data = await mkdtemp(join(tmpdir(), "salotto-id-"));
  const profile = join(data, "chrome-profile");
  await mkdir(profile);
  const site = (port: number): BrowserSite => ({ base: `http://127.0.0.1:${port}`, port, profile, dataDir: data, tries: 2 });
  return { data, profile, site, done: () => rm(data, { recursive: true, force: true }) };
}

test("identità: il Chrome di Salotto (DevToolsActivePort nel profilo) è accettato, senza chiedere la riga di comando", async () => {
  const t = await setup();
  const c = await fakeChrome("aaaa-1111");
  try {
    await writeFile(join(t.profile, "DevToolsActivePort"), `${c.port}\n/devtools/browser/aaaa-1111`);
    assert.equal(await verifyBrowser(t.site(c.port)), `ws://127.0.0.1:${c.port}/devtools/browser/aaaa-1111`);
    assert.ok(!c.methods.includes("Browser.getBrowserCommandLine"));
  } finally { await c.stop(); await t.done(); }
});

test("identità: un Chrome estraneo (profilo diverso, nessun file nel nostro) è rifiutato", async () => {
  const t = await setup();
  const c = await fakeChrome("zzzz-9999");
  try {
    await assert.rejects(verifyBrowser(t.site(c.port)), /non è quello di Salotto/);
    // File vecchio di un avvio precedente (altro id): non basta.
    await writeFile(join(t.profile, "DevToolsActivePort"), `${c.port}\n/devtools/browser/aaaa-1111`);
    await assert.rejects(verifyBrowser(t.site(c.port)), /non è quello di Salotto/);
    // Stesso id ma porta diversa nel file: no.
    await writeFile(join(t.profile, "DevToolsActivePort"), `${c.port + 1}\n/devtools/browser/zzzz-9999`);
    await assert.rejects(verifyBrowser(t.site(c.port)), /non è quello di Salotto/);
  } finally { await c.stop(); await t.done(); }
});

test("identità: porta che non risponde = rifiuto", async () => {
  const t = await setup();
  const c = await fakeChrome("aaaa-1111");
  const port = c.port;
  await c.stop();
  try {
    await assert.rejects(verifyBrowser(t.site(port)));
  } finally { await t.done(); }
});

test("identità: il file compare un attimo dopo l'avvio (Chrome lo scrive subito dopo la porta)", async () => {
  const t = await setup();
  const c = await fakeChrome("aaaa-1111");
  try {
    const later = setTimeout(() => void writeFile(join(t.profile, "DevToolsActivePort"), `${c.port}\n/devtools/browser/aaaa-1111`), 150);
    const site = { ...t.site(c.port), tries: 10 };
    assert.ok(await verifyBrowser(site));
    clearTimeout(later);
  } finally { await c.stop(); await t.done(); }
});

test("quitChrome: chiude il Chrome nostro, mai uno estraneo", async () => {
  const t = await setup();
  const ours = await fakeChrome("aaaa-1111");
  const foreign = await fakeChrome("zzzz-9999");
  try {
    await writeFile(join(t.profile, "DevToolsActivePort"), `${ours.port}\n/devtools/browser/aaaa-1111`);
    assert.equal(await quitChrome(t.site(foreign.port)), false);
    assert.equal(foreign.closed, false, "il Chrome estraneo non riceve Browser.close");
    assert.deepEqual(foreign.methods, []);
    assert.equal(await quitChrome(t.site(ours.port)), true);
    assert.equal(ours.closed, true);
  } finally { await ours.stop(); await foreign.stop(); await t.done(); }
});

test("profilo: percorsi risolti con realpath, un collegamento che esce dalla cartella dati è rifiutato", async () => {
  const t = await setup();
  const elsewhere = await mkdtemp(join(tmpdir(), "salotto-altro-"));
  try {
    assert.ok((await resolveProfile(t.profile, t.data)).endsWith("chrome-profile"));
    const link = join(t.data, "profilo-collegato");
    await symlink(elsewhere, link);
    await assert.rejects(resolveProfile(link, t.data), /non sta dentro/);
    // Il profilo non può coincidere con la cartella dati stessa, né stare fuori.
    await assert.rejects(resolveProfile(t.data, t.data), /non sta dentro/);
    await assert.rejects(resolveProfile(elsewhere, t.data), /non sta dentro/);
    // La cartella dati può essere essa stessa un collegamento: si confrontano i percorsi veri.
    const dataLink = join(elsewhere, "dati");
    await symlink(t.data, dataLink);
    assert.ok(await resolveProfile(join(dataLink, "chrome-profile"), dataLink));
  } finally { await rm(elsewhere, { recursive: true, force: true }); await t.done(); }
});

test("DevToolsActivePort e confronto: forme strane non passano", () => {
  assert.deepEqual(parseActivePort("9222\n/devtools/browser/ab-12\n"), { port: 9222, path: "/devtools/browser/ab-12" });
  for (const bad of ["", "9222", "x\n/devtools/browser/a", "9222\n/altro/percorso", "9222\n/devtools/browser/a/../b", "0\n/devtools/browser/a"]) assert.equal(parseActivePort(bad), null, bad);
  const a = { port: 9222, path: "/devtools/browser/ab" };
  assert.equal(sameBrowser("ws://127.0.0.1:9222/devtools/browser/ab", a), true);
  assert.equal(sameBrowser("ws://evil.test:9222/devtools/browser/ab", a), false);
  assert.equal(sameBrowser("wss://127.0.0.1:9222/devtools/browser/ab", a), false);
  assert.equal(sameBrowser("ws://127.0.0.1:9223/devtools/browser/ab", a), false);
  assert.equal(sameBrowser("ws://127.0.0.1:9222/devtools/browser/xx", a), false);
  assert.equal(sameBrowser("ws://127.0.0.1:9222/devtools/browser/ab", null), false);
});

import * as chrome from "../src/chrome.js";

test("ensureChrome: dopo l'avvio verifica l'identità; porta occupata da un estraneo = no, senza lanciare un secondo Chrome", async () => {
  const t = await setup();
  const foreign = await fakeChrome("zzzz-9999");
  let launched = 0;
  try {
    assert.equal(await chrome.ensureChrome(t.site(foreign.port), async () => void launched++, 500), false);
    assert.equal(launched, 0, "porta occupata: non si lancia un altro Chrome");
    assert.match(chrome.lastChromeError ?? "", /non è quello di Salotto/);
    // Chrome nostro già su: ok.
    await writeFile(join(t.profile, "DevToolsActivePort"), `${foreign.port}\n/devtools/browser/zzzz-9999`);
    assert.equal(await chrome.ensureChrome(t.site(foreign.port), async () => void launched++, 500), true);
    assert.equal(chrome.lastChromeError, null);
  } finally { await foreign.stop(); await t.done(); }
});

test("ensureChrome: lanciato ma la porta non risponde, o risponde un estraneo dopo l'avvio = no", async () => {
  const t = await setup();
  const free = await fakeChrome("x"); const dead = free.port; await free.stop();
  try {
    assert.equal(await chrome.ensureChrome(t.site(dead), async () => {}, 400), false);
    assert.match(chrome.lastChromeError ?? "", /non risponde/);
  } finally { await t.done(); }
  // Un Chrome estraneo che risponde sulla porta dopo l'avvio: l'identità lo scarta.
  const t2 = await setup();
  const f2 = await fakeChrome("zzzz-9999");
  try {
    assert.equal(await chrome.ensureChrome(t2.site(f2.port), async () => {}, 400), false);
  } finally { await f2.stop(); await t2.done(); }
});
