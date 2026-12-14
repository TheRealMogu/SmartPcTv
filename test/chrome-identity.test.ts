// Identità del Chrome, contro un finto server DevTools che si comporta come Chrome vero:
// scrive DevToolsActivePort nel proprio profilo SOLO se è partito con --remote-debugging-port=0 (con una porta fissa
// Chrome vero non lo scrive), sceglie lui la porta, e Browser.getBrowserCommandLine fallisce senza --enable-automation.
// Il confronto con un Chrome reale sta in chrome-real.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { chmod, mkdtemp, mkdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { ensureChrome, parseActivePort, prepareProfile, quitChrome, resolveProfile, sameBrowser, verifyBrowser, type BrowserSite } from "../src/chrome.js";

interface Fake { port: number; id: string; methods: string[]; closed: boolean; stop: () => Promise<void> }

/** Avvia un finto Chrome col profilo `profile`. `portArg`: 0 = porta scelta dal sistema (e file scritto), altro = porta "fissa" (file NON scritto). */
async function startFake(id: string, profile: string, portArg: number): Promise<Fake> {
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
  if (portArg === 0) await writeFile(join(profile, "DevToolsActivePort"), `${f.port}\n/devtools/browser/${id}`);
  f.stop = () => new Promise((r) => { for (const c of wss.clients) c.terminate(); http.close(() => r()); http.closeAllConnections?.(); });
  return f;
}

async function setup() {
  const data = await mkdtemp(join(tmpdir(), "salotto-id-"));
  const profile = join(data, "chrome-profile");
  await mkdir(profile);
  const site: BrowserSite = { profile, dataDir: data, tries: 2, state: { port: null } };
  return { data, profile, site, done: () => rm(data, { recursive: true, force: true }) };
}

test("identità: Chrome partito con porta 0 (scrive il file) è accettato; la porta si scopre dal file", async () => {
  const t = await setup();
  const c = await startFake("aaaa-1111", t.profile, 0);
  try {
    assert.equal(await verifyBrowser(t.site), `ws://127.0.0.1:${c.port}/devtools/browser/aaaa-1111`);
    assert.equal(t.site.state.port, c.port);
    assert.ok(!c.methods.includes("Browser.getBrowserCommandLine"));
  } finally { await c.stop(); await t.done(); }
});

test("identità: con una porta fissa Chrome non scrive il file, e senza il file non si comanda (il difetto del Chrome vero)", async () => {
  const t = await setup();
  const c = await startFake("aaaa-1111", t.profile, 9222);
  try {
    await assert.rejects(verifyBrowser(t.site), /DevToolsActivePort non trovato/);
    assert.equal(t.site.state.port, null);
  } finally { await c.stop(); await t.done(); }
});

test("identità: un Chrome estraneo (altro profilo) non passa; un file vecchio dopo un crash nemmeno", async () => {
  const t = await setup();
  const other = await mkdtemp(join(tmpdir(), "salotto-altro-"));
  const foreign = await startFake("zzzz-9999", other, 0); // scrive il file nel SUO profilo, non nel nostro
  try {
    await assert.rejects(verifyBrowser(t.site), /non trovato/);
    // Il nostro Chrome parte, scrive il file, poi crolla: il file resta ma la porta è muta.
    const ours = await startFake("aaaa-1111", t.profile, 0);
    const dead = ours.port;
    assert.ok(await verifyBrowser(t.site));
    await ours.stop();
    await assert.rejects(verifyBrowser(t.site), /vecchio/);
    assert.equal(t.site.state.port, null, "porta dimenticata");
    // Nel frattempo un estraneo occupa proprio la vecchia porta con un altro id: il file non lo "autentica".
    await writeFile(join(t.profile, "DevToolsActivePort"), `${foreign.port}\n/devtools/browser/aaaa-1111`);
    await assert.rejects(verifyBrowser(t.site), /non è quello di Salotto/);
    void dead;
  } finally { await foreign.stop(); await rm(other, { recursive: true, force: true }); await t.done(); }
});

test("identità: il file compare un attimo dopo l'avvio (si aspetta, con nuovi tentativi)", async () => {
  const t = await setup();
  let c: Fake | undefined;
  try {
    setTimeout(() => void startFake("aaaa-1111", t.profile, 0).then((x) => (c = x)), 300);
    assert.ok(await verifyBrowser(t.site, 15));
  } finally { await c?.stop(); await t.done(); }
});

test("ensureChrome: riaggancia il Chrome già vivo senza lanciarne un altro", async () => {
  const t = await setup();
  const c = await startFake("aaaa-1111", t.profile, 0);
  let launched = 0;
  try {
    assert.equal(await ensureChrome(t.site, async () => void launched++, 2), true);
    assert.equal(launched, 0);
  } finally { await c.stop(); await t.done(); }
});

test("ensureChrome: nessun Chrome (anche con file vecchio) → lo lancia e aspetta il file; se non compare, errore chiaro", async () => {
  const t = await setup();
  const mod = await import("../src/chrome.js");
  let c: Fake | undefined;
  try {
    await writeFile(join(t.profile, "DevToolsActivePort"), `1\n/devtools/browser/vecchio-0000`); // resto di un crash
    assert.equal(await ensureChrome(t.site, async () => { c = await startFake("nuovo-2222", t.profile, 0); }, 5), true);
    assert.equal(mod.lastChromeError, null);
    await c!.stop();
    // Lanciato con una porta fissa: il file non compare e si dice perché.
    await rm(join(t.profile, "DevToolsActivePort"));
    assert.equal(await ensureChrome(t.site, async () => { c = await startFake("fisso-3333", t.profile, 9222); }, 3), false);
    assert.match(mod.lastChromeError ?? "", /DevToolsActivePort non trovato/);
  } finally { await c?.stop(); await t.done(); }
});

test("quitChrome: chiude il Chrome nostro, e non fa nulla se il file non lo identifica", async () => {
  const t = await setup();
  const other = await mkdtemp(join(tmpdir(), "salotto-altro-"));
  const foreign = await startFake("zzzz-9999", other, 0);
  const ours = await startFake("aaaa-1111", t.profile, 0);
  try {
    // Il file dice "aaaa" ma sulla sua porta risponde un altro id: nessun Browser.close.
    await writeFile(join(t.profile, "DevToolsActivePort"), `${foreign.port}\n/devtools/browser/aaaa-1111`);
    assert.equal(await quitChrome(t.site), false);
    assert.equal(foreign.closed, false);
    assert.deepEqual(foreign.methods, []);
    await writeFile(join(t.profile, "DevToolsActivePort"), `${ours.port}\n/devtools/browser/aaaa-1111`);
    assert.equal(await quitChrome(t.site), true);
    assert.equal(ours.closed, true);
  } finally { await ours.stop(); await foreign.stop(); await rm(other, { recursive: true, force: true }); await t.done(); }
});

test("profilo: un collegamento che esce dalla cartella dati non fa cambiare permessi a nessuno (prima si risolve, poi chmod)", async () => {
  const t = await setup();
  const elsewhere = await mkdtemp(join(tmpdir(), "salotto-altro-"));
  try {
    await chmod(elsewhere, 0o755);
    const link = join(t.data, "profilo-collegato");
    await symlink(elsewhere, link);
    await assert.rejects(prepareProfile({ profile: link, dataDir: t.data }), /non sta dentro/);
    assert.equal((await stat(elsewhere)).mode & 0o777, 0o755, "la cartella fuori non è stata toccata");
    // Profilo normale: creato 0700, e il file della porta vecchio viene tolto.
    const fresh = join(t.data, "nuovo-profilo");
    const real = await prepareProfile({ profile: fresh, dataDir: t.data });
    assert.equal((await stat(real)).mode & 0o777, 0o700);
    await writeFile(join(real, "DevToolsActivePort"), "1\n/devtools/browser/x");
    await chmod(real, 0o755);
    await prepareProfile({ profile: fresh, dataDir: t.data });
    assert.equal((await stat(real)).mode & 0o777, 0o700);
    await assert.rejects(stat(join(real, "DevToolsActivePort")));
  } finally { await rm(elsewhere, { recursive: true, force: true }); await t.done(); }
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
  const a = { port: 9222, path: "/devtools/browser/ab" }; // porta d'esempio
  assert.equal(sameBrowser("ws://127.0.0.1:9222/devtools/browser/ab", a), true);
  assert.equal(sameBrowser("ws://evil.test:9222/devtools/browser/ab", a), false);
  assert.equal(sameBrowser("wss://127.0.0.1:9222/devtools/browser/ab", a), false);
  assert.equal(sameBrowser("ws://127.0.0.1:9223/devtools/browser/ab", a), false, "porta diversa da quella del file");
  assert.equal(sameBrowser("ws://127.0.0.1:9222/devtools/browser/xx", a), false);
  assert.equal(sameBrowser("ws://127.0.0.1:9222/devtools/browser/ab", null), false);
});
