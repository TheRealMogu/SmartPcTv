// Prove di sicurezza che non hanno bisogno del server: indirizzi, SSRF, file, overlay.
import { test } from "node:test";
import { copies, onlyCopy, assertMode } from "./helpers.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { isPrivateAddress, parseV6 } from "../src/network.js";
import { guardedLookup, netPolicy, safeFetch, assertPublicHost } from "../src/net-safe.js";
import { isWebUrl, normalizeUrl, sanitizeSite, SiteStore } from "../src/sites.js";
import { navigate } from "../src/chrome.js";
import { BINDING, navPayload, SOURCE_FILE } from "../src/overlay.js";
import { atomicWrite, ensurePrivateDir } from "../src/fsutil.js";
import { fetchIcon } from "../src/icons.js";
import { SettingsStore } from "../src/settings.js";

test("SSRF: indirizzi non pubblici riconosciuti in tutte le forme", () => {
  const blocked = [
    "0.0.0.0", "10.1.2.3", "127.0.0.1", "127.255.255.254", "100.64.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1",
    "192.0.0.1", "192.0.2.5", "198.18.0.1", "198.51.100.7", "203.0.113.9", "224.0.0.1", "239.255.255.250", "240.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:a00:1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2002:c0a8:101::1",
    "fe80::1", "febf::1", "fec0::1", "fc00::1", "fd12:3456::1", "ff02::1", "2001:db8::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::127.0.0.1",
    "non-un-indirizzo:::", "1.2.3", "999.1.1.1",
  ];
  for (const a of blocked) assert.equal(isPrivateAddress(a), true, a);
  const open = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "2606:4700:4700::1111", "2a00:1450:4002::65", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"];
  for (const a of open) assert.equal(isPrivateAddress(a), false, a);
  assert.equal(parseV6("::1")!.at(-1), 1);
  assert.equal(parseV6("1::2::3"), null);
});

test("SSRF: nomi e indirizzi privati rifiutati prima di collegarsi", async () => {
  for (const h of ["localhost", "foo.localhost", "stampante.local", "router.internal", "127.0.0.1", "10.0.0.5", "[::1]", "169.254.169.254", ""]) {
    await assert.rejects(assertPublicHost(h), /privato/, h);
  }
});

test("SSRF: URL con schema o credenziali strane rifiutati da safeFetch", async () => {
  for (const u of ["file:///etc/passwd", "ftp://example.it/", "javascript:alert(1)", "https://utente:pw@example.it/", "http://127.0.0.1:1/", "http://[::1]:1/", "http://169.254.169.254/latest/meta-data/", "http://0x7f000001/", "http://2130706433/"]) {
    await assert.rejects(safeFetch(u, { timeoutMs: 1000 }), () => true, u);
  }
  await assert.rejects(safeFetch("https://example.it/" + "a".repeat(3000)), /lungo/);
});

/** Server di prova su un indirizzo di loopback, con la regola degli indirizzi cambiata solo per questa prova. */
type Reply = { status: number; headers?: Record<string, string>; body?: Buffer | string; delayMs?: number };

// Le prove SSRF con due server usano 127.0.0.1 e 127.0.0.2: Linux e Windows rispondono su tutta 127/8,
// macOS solo su 127.0.0.1 (127.0.0.2 va aggiunto a mano su lo0). Lì si saltano, col motivo.
const secondLoopback = await new Promise<boolean>((r) => {
  const s = createServer();
  s.once("error", () => r(false));
  s.listen(0, "127.0.0.2", () => s.close(() => r(true)));
});
const needs2 = { skip: secondLoopback ? false : "127.0.0.2 non disponibile su questo sistema (macOS: solo 127.0.0.1 su lo0)" };

async function withLoopbackPolicy<T>(allow: string[], fn: (ctl: { port: (ip: string) => number; hits: Record<string, number>; lookups: string[] }) => Promise<T>, handlers: Record<string, (url: string) => Reply>): Promise<T> {
  const saved = { ...netPolicy };
  const hits: Record<string, number> = {};
  const servers: Server[] = [];
  const ports: Record<string, number> = {};
  for (const ip of ["127.0.0.1", "127.0.0.2"]) {
    const s = createServer((req, res) => {
      hits[ip] = (hits[ip] ?? 0) + 1;
      const h = handlers[ip]?.(req.url ?? "/") ?? { status: 200, body: "ok" };
      setTimeout(() => {
        res.writeHead(h.status, h.headers);
        res.end(h.body);
      }, h.delayMs ?? 0);
    });
    await new Promise<void>((r) => s.listen(0, ip, () => r()));
    ports[ip] = (s.address() as { port: number }).port;
    servers.push(s);
  }
  const lookups: string[] = [];
  netPolicy.isPrivate = (a) => !allow.includes(a) && saved.isPrivate(a);
  netPolicy.lookup = ((host: string, opts: unknown, cb: unknown) => {
    lookups.push(host);
    const map: Record<string, string> = { "buono.example": "127.0.0.1", "cattivo.example": "127.0.0.2" };
    const ip = map[host];
    const done = (typeof opts === "function" ? opts : cb) as (e: Error | null, a?: unknown) => void;
    if (!ip) return done(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
    done(null, [{ address: ip, family: 4 }]);
  }) as unknown as typeof netPolicy.lookup;
  try {
    return await fn({ port: (ip) => ports[ip]!, hits, lookups });
  } finally {
    Object.assign(netPolicy, saved);
    await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  }
}

test("SSRF: un nome che punta a un indirizzo privato non si contatta mai (nessuna richiesta arriva al server)", needs2, async () => {
  await withLoopbackPolicy(["127.0.0.1"], async ({ port, hits }) => {
    await assert.rejects(safeFetch(`http://cattivo.example:${port("127.0.0.2")}/`, { timeoutMs: 2000 }), /privato/);
    assert.equal(hits["127.0.0.2"] ?? 0, 0);
    const ok = await safeFetch(`http://buono.example:${port("127.0.0.1")}/`, { timeoutMs: 2000 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.toString(), "ok");
  }, {});
});

test("SSRF: DNS rebinding — il controllo è sull'indirizzo della connessione, non su una risoluzione a parte", needs2, async () => {
  // Il nome prima risponde con un indirizzo ammesso e poi con uno privato: la seconda risoluzione (quella della connessione) deve fallire.
  await withLoopbackPolicy(["127.0.0.1"], async ({ port, hits }) => {
    let n = 0;
    const real = netPolicy.lookup;
    netPolicy.lookup = ((host: string, opts: unknown, cb: unknown) => {
      n++;
      const ip = n === 1 ? "127.0.0.1" : "127.0.0.2";
      ((typeof opts === "function" ? opts : cb) as (e: null, a: unknown) => void)(null, [{ address: ip, family: 4 }]);
    }) as unknown as typeof netPolicy.lookup;
    try {
      await assertPublicHost("rimbalzo.example"); // "primo controllo" superato
      await assert.rejects(safeFetch(`http://rimbalzo.example:${port("127.0.0.2")}/`, { timeoutMs: 2000 }), /privato/);
      assert.equal(hits["127.0.0.2"] ?? 0, 0, "il server privato non ha visto nulla");
    } finally {
      netPolicy.lookup = real;
    }
  }, {});
});

test("SSRF: i redirect si ricontrollano a ogni salto (anche verso IP letterali e nomi privati)", needs2, async () => {
  await withLoopbackPolicy(["127.0.0.1"], async ({ port, hits }) => {
    for (const target of [`http://cattivo.example:${port("127.0.0.2")}/segreto`, "http://10.0.0.1/", "http://169.254.169.254/latest/", "http://[::1]/", "file:///etc/passwd", "http://localhost/"]) {
      await assert.rejects(safeFetch(`http://buono.example:${port("127.0.0.1")}/rimanda?${encodeURIComponent(target)}`, { timeoutMs: 2000 }), () => true, target);
    }
    assert.equal(hits["127.0.0.2"] ?? 0, 0);
  }, {
    "127.0.0.1": (url) => ({ status: 302, headers: { Location: decodeURIComponent(url.split("?")[1] ?? "") } }),
  });
});

test("SSRF: limite di redirect, dimensione (anche dopo la decompressione) e timeout", needs2, async () => {
  const { gzipSync } = await import("node:zlib");
  await withLoopbackPolicy(["127.0.0.1"], async ({ port }) => {
    const base = `http://buono.example:${port("127.0.0.1")}`;
    await assert.rejects(safeFetch(`${base}/loop`, { timeoutMs: 2000, maxRedirects: 3 }), /redirect/);
    const cut = await safeFetch(`${base}/grande`, { timeoutMs: 3000, maxBytes: 1000 });
    assert.equal(cut.body.length, 1000, "si ferma al limite");
    const bomb = await safeFetch(`${base}/bomba`, { timeoutMs: 3000, maxBytes: 5000 });
    assert.equal(bomb.body.length, 5000, "una risposta compressa non supera il limite una volta aperta");
    const plain = await safeFetch(`${base}/compresso`, { timeoutMs: 3000 });
    assert.equal(plain.body.toString(), "ciao ciao ciao");
    const t0 = Date.now();
    await assert.rejects(safeFetch(`${base}/lento`, { timeoutMs: 300 }));
    assert.ok(Date.now() - t0 < 2000, "il timeout scatta");
  }, {
    "127.0.0.1": (url): Reply =>
      url === "/loop" ? { status: 302, headers: { Location: "/loop" } }
      : url === "/grande" ? { status: 200, body: Buffer.alloc(200_000, 97) }
      : url === "/bomba" ? { status: 200, headers: { "Content-Encoding": "gzip" }, body: gzipSync(Buffer.alloc(5_000_000, 97)) }
      : url === "/compresso" ? { status: 200, headers: { "Content-Encoding": "gzip" }, body: gzipSync("ciao ciao ciao") }
      : url === "/lento" ? { status: 200, body: "tardi", delayMs: 1500 }
      : { status: 200, body: "ok" },
  });
});

test("SSRF: guardedLookup rifiuta anche una risposta DNS mista (un indirizzo pubblico e uno privato)", async () => {
  const saved = netPolicy.lookup;
  netPolicy.lookup = ((_h: string, _o: unknown, cb: (e: null, a: unknown) => void) => cb(null, [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.7", family: 4 }])) as unknown as typeof netPolicy.lookup;
  try {
    const err = await new Promise<Error | null>((res) => guardedLookup("misto.example", { all: true }, (e) => res(e)));
    assert.match(String(err?.message), /privato/);
  } finally {
    netPolicy.lookup = saved;
  }
});

test("indirizzi dei siti: isWebUrl e normalizeUrl", () => {
  for (const u of ["https://a.example.it", "http://a.example.it/x?y=1#z", "https://a.example.it:8443/"]) assert.equal(isWebUrl(u), true, u);
  for (const u of ["javascript:alert(1)", "file:///x", "chrome://settings", "data:text/html,x", "ftp://a.it", "https://u:p@a.it", "https://a.it/ \n", "", null, 5, "https://" + "a".repeat(2100)]) assert.equal(isWebUrl(u as unknown), false, String(u).slice(0, 30));
  assert.equal(normalizeUrl("esempio.it"), "https://esempio.it");
  assert.equal(normalizeUrl("esempio.it:8080/x"), "https://esempio.it:8080/x");
  for (const u of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "javascript://x.it/%0aalert(1)", "file:///etc/passwd", "chrome://flags", "data:text/html,<b>", "vbscript:x", "https://u:p@a.it", "http://u@a.it", "ftp://a.it", "a b.it"]) assert.equal(normalizeUrl(u), null, u);
});

test("navigate: a Chrome non arriva mai un indirizzo che non sia http(s) pulito", async () => {
  for (const u of ["javascript:alert(1)", "file:///etc/passwd", "chrome://settings", "data:text/html,x", "https://u:p@a.it", "about:blank"]) {
    await assert.rejects(navigate(u), /non ammesso/, u);
  }
});

test("sites.json: voci con indirizzi non validi scartate in lettura, copia di sicurezza, permessi 0600", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-sec-"));
  try {
    const file = join(dir, "sites.json");
    await writeFile(file, JSON.stringify([
      { id: "a1", name: "Buono", url: "https://buono.example.it", order: 0, iconPath: "../../etc/passwd", zoom: 999, history: [{ url: "javascript:x", successes: 1, lastSuccessAt: "ieri" }, { url: "https://b.example.it", successes: 2, lastSuccessAt: "ieri" }], fallbackUrls: ["file:///x", "https://c.example.it"], domainPattern: "(", lastGoodUrl: "chrome://x" },
      { id: "a2", name: "Cattivo", url: "javascript:alert(1)", order: 1 },
      { id: "a3", name: "Credenziali", url: "https://u:p@x.it", order: 2 },
      { id: "../a4", name: "IdStrano", url: "https://x.it", order: 3 },
      { id: "a1", name: "Doppione", url: "https://x.it", order: 4 },
      "stringa", null, 42,
    ]));
    const s = new SiteStore(file);
    const logs: string[] = [];
    const orig = console.error;
    console.error = (m: string) => void logs.push(String(m));
    try { await s.load(); } finally { console.error = orig; }
    assert.deepEqual(s.list().map((x) => x.id), ["a1"]);
    const a = s.get("a1")!;
    assert.equal(a.iconPath, null, "percorso fuori cartella ignorato");
    assert.equal(a.zoom, undefined);
    assert.deepEqual(a.history!.map((h) => h.url), ["https://b.example.it"]);
    assert.deepEqual(a.fallbackUrls, ["https://c.example.it"]);
    assert.equal(a.domainPattern, undefined);
    assert.equal(a.lastGoodUrl, undefined);
    assert.ok(logs.some((l) => l.includes("voci non valide")));
    assert.ok(!logs.join("\n").includes("Cattivo"), "i nomi dei siti non finiscono nel log");
    assert.ok((await onlyCopy(file)).length > 0);
    await s.add({ name: "Nuovo", url: "https://nuovo.example.it" });
    await assertMode(file, 0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("sanitizeSite: tipi sbagliati non passano", () => {
  for (const x of [null, undefined, 5, "x", [], {}, { id: "a", name: "", url: "https://a.it", order: 0 }, { id: "a", name: "A", url: "https://a.it", order: "0" }, { id: "a", name: "A", url: "https://a.it", order: Infinity }]) assert.equal(sanitizeSite(x), null);
  const s = sanitizeSite({ id: "a", name: "N".repeat(100), url: "https://a.it", order: 1, color: "rosso", dynamic: "sì", useSiteNav: 1, signature: "s".repeat(500) })!;
  assert.equal(s.name.length, 40);
  assert.equal(s.color, undefined);
  assert.equal(s.dynamic, undefined);
  assert.equal(s.useSiteNav, undefined);
  assert.equal(s.signature!.length, 200);
});

test("settings.json: valori sbagliati tornano ai predefiniti; permessi 0600", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-sec-"));
  try {
    const file = join(dir, "settings.json");
    await writeFile(file, JSON.stringify({ sensitivity: "alta", background: { kind: "javascript", color: "url(x)", blur: 9999, dim: -4 }, quickKeys: { enabled: 3, ids: [1, {}] } }));
    const s = new SettingsStore(file);
    await s.load();
    const v = s.get();
    assert.equal(v.sensitivity, 5);
    assert.equal(v.background.kind, "solid");
    assert.match(v.background.color, /^#[0-9A-F]{6}$/);
    assert.ok(v.background.blur <= 40 && v.background.dim >= 0);
    assert.ok(!("quickKeys" in v), "impostazione di una versione precedente: ignorata");
    await s.update({ sensitivity: 7 });
    await assertMode(file, 0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("file JSON troncati: settings.json e sites.json non fermano l'avvio, copia .rovinato e valori predefiniti", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-sec-"));
  const orig = console.error;
  const logs: string[] = [];
  console.error = (m: string) => void logs.push(String(m));
  try {
    const sf = join(dir, "settings.json");
    await writeFile(sf, '{"sensitivity": 8, "backgro');
    const s = new SettingsStore(sf);
    await s.load();
    assert.equal(s.get().sensitivity, 5, "valori predefiniti");
    assert.equal(await onlyCopy(sf), '{"sensitivity": 8, "backgro');
    await s.update({ sensitivity: 7 });
    assert.equal(JSON.parse(await readFile(sf, "utf8")).sensitivity, 7, "dopo il primo salvataggio il file è sano");

    const f = join(dir, "sites.json");
    await writeFile(f, '[{"id":"a","name":"A","url":"https://a.');
    const st = new SiteStore(f);
    await st.load();
    assert.ok(st.list().length > 0, "siti iniziali");
    assert.equal(await onlyCopy(f), '[{"id":"a","name":"A","url":"https://a.');
    assert.ok(Array.isArray(JSON.parse(await readFile(f, "utf8"))), "il file riscritto è valido");

    // Un JSON valido ma di forma sbagliata (non un elenco) segue la stessa strada.
    await writeFile(f, '{"siti": []}');
    const st2 = new SiteStore(f);
    await st2.load();
    assert.ok(st2.list().length > 0);
    assert.equal((await copies(f)).length, 2, "una nuova copia, la precedente intatta");
    assert.equal(await readFile((await copies(f))[1]!, "utf8"), '{"siti": []}');
    assert.ok(logs.some((l) => l.includes("rovinato")));
  } finally {
    console.error = orig;
    await rm(dir, { recursive: true, force: true });
  }
});

test("fsutil: scrittura atomica 0600, cartelle 0700 anche se esistevano più larghe, nessun .tmp rimasto", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-sec-"));
  try {
    const sub = join(dir, "dati");
    await ensurePrivateDir(sub);
    const { chmod, readdir } = await import("node:fs/promises");
    await chmod(sub, 0o755);
    await ensurePrivateDir(sub);
    await assertMode(sub, 0o700);
    await atomicWrite(join(sub, "x.json"), "{}");
    await assertMode(join(sub, "x.json"), 0o600);
    await atomicWrite(join(sub, "x.json"), "{\"a\":1}");
    assert.equal(await readFile(join(sub, "x.json"), "utf8"), "{\"a\":1}");
    assert.deepEqual((await readdir(sub)).filter((f) => f.endsWith(".tmp")), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("icone: nome file deciso dal server, 0600, contenuto riconosciuto dai byte (non dal Content-Type); SVG scartato", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-sec-"));
  try {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 1)]);
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>" + " ".repeat(200));
    const get = async (url: string) => ({ status: 200, finalUrl: url, contentType: "image/png", body: url.includes("evil") ? svg : url.endsWith("/") ? Buffer.from(`<link rel="icon" href="../../../evil.svg"><link rel="icon" href="/img/../../x.png">`) : png });
    const name = await fetchIcon("https://sito.example.it/", "id-1234", get, join(dir, "icons"));
    assert.equal(name, "id-1234.png");
    await assertMode(join(dir, "icons", name!), 0o600);
    await assertMode(join(dir, "icons"), 0o700);
    const onlySvg = await fetchIcon("https://sito.example.it/", "id-5678", async (url) => ({ status: 200, finalUrl: url, contentType: "image/png", body: svg }), join(dir, "icons2"));
    assert.equal(onlySvg, null, "un file che non è un'immagine vera non si salva");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("overlay: il binding accetta solo home e indietro, ha nome casuale e lo script lo toglie da window", async () => {
  assert.equal(navPayload("home"), "home");
  assert.equal(navPayload("back"), "back");
  for (const p of ["", "HOME", "home ", "quit", "power", "http://x", { a: 1 }, null, undefined, 1, ["home"]]) assert.equal(navPayload(p), null, String(p));
  assert.match(BINDING, /^_s[0-9a-f]{24}$/);
  const src = await readFile(SOURCE_FILE, "utf8");
  assert.ok(src.includes("__BINDING__") && !/salottoNav/.test(src), "il nome non è scritto nel sorgente");
  // Esecuzione con un window finto: il binding sparisce subito, prima di qualunque altra cosa.
  const calls: string[] = [];
  const win: Record<string, unknown> = { [BINDING]: (a: string) => calls.push(a), location: { protocol: "https:", origin: "https://sito.example" } };
  win.window = win;
  const ctx = vm.createContext(win);
  try { vm.runInContext(src.replaceAll("__BINDING__", BINDING).replaceAll("__TV_ORIGIN__", "http://127.0.0.1:3000"), ctx); } catch { /* manca il DOM: non importa */ }
  assert.equal(BINDING in win, false, "la pagina non trova il binding");
});

test("rete: il server ascolta solo su 127.0.0.1 (e sull'IP della LAN se c'è), Chrome DevTools solo su 127.0.0.1", async () => {
  const { HOST, DEBUG_HOST } = await import("../src/config.js");
  assert.equal(HOST, "127.0.0.1");
  assert.equal(DEBUG_HOST, "127.0.0.1");
  const { readdir } = await import("node:fs/promises");
  const files = (await readdir(new URL("../src", import.meta.url))).filter((f) => f.endsWith(".ts"));
  const routes = (await readdir(new URL("../src/routes", import.meta.url))).map((f) => `routes/${f}`);
  for (const f of [...files, ...routes]) {
    const code = await readFile(new URL(`../src/${f}`, import.meta.url), "utf8");
    assert.ok(!/listen\([^)]*(?<![\d.])0\.0\.0\.0(?![\d.])|listen\([^)]*"::"|host:\s*"(0\.0\.0\.0|::)"/.test(code.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "")), `${f}: nessun bind su tutte le interfacce`);
  }
  const chrome = await readFile(new URL("../src/chrome.ts", import.meta.url), "utf8");
  assert.match(chrome, /--remote-debugging-address=\$\{DEBUG_HOST\}/);
  assert.match(chrome, /"--remote-debugging-port=0"/, "porta scelta dal sistema: solo così Chrome scrive DevToolsActivePort");
  assert.ok(!/--remote-debugging-port=\$|9222/.test(chrome), "nessuna porta fissa");
});

test("processi: solo argomenti in elenco, mai una shell", async () => {
  const { readdir } = await import("node:fs/promises");
  const files = (await readdir(new URL("../src", import.meta.url))).filter((f) => f.endsWith(".ts"));
  for (const f of files) {
    const code = (await readFile(new URL(`../src/${f}`, import.meta.url), "utf8")).replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
    assert.ok(!/\bshell\s*:\s*true/.test(code), `${f}: shell: true`);
    assert.ok(!/(?<![.\w])(exec|execSync|spawnSync)\s*\(/.test(code.replace(/execFile\w*\s*\(/g, "")), `${f}: exec con stringa di comando`);
    for (const m of code.matchAll(/\b(spawn|execFile)\s*\(\s*([^,]+),\s*(\[|\w+)/g)) {
      assert.ok(m[3] === "[" || /args/i.test(m[3]!), `${f}: ${m[0]} deve avere un elenco di argomenti`);
    }
  }
});

test("fsutil: tante scritture insieme sullo stesso file non si pestano i piedi (ultima vince, nessun .tmp)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-sec-"));
  try {
    const f = join(dir, "d.json");
    await Promise.all(Array.from({ length: 60 }, (_, i) => atomicWrite(f, JSON.stringify({ i }))));
    assert.deepEqual(JSON.parse(await readFile(f, "utf8")), { i: 59 });
    const { readdir } = await import("node:fs/promises");
    assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith(".tmp")), []);
    await assertMode(f, 0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("dipendenze: versioni esatte, Node 22 richiesto, package-lock presente e coerente", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
  for (const sec of ["dependencies", "devDependencies"]) {
    for (const [name, ver] of Object.entries(pkg[sec] as Record<string, string>)) {
      assert.match(ver, /^\d+\.\d+\.\d+$/, `${name}@${ver}: versione non esatta`);
      assert.equal(lock.packages[`node_modules/${name}`].version, ver, `${name}: package-lock diverso da package.json`);
    }
  }
  assert.equal(pkg.engines.node, ">=22");
  assert.match(await readFile(new URL("../.npmrc", import.meta.url), "utf8"), /save-exact=true/);
});

test("quarantena: nomi con data e ora, una copia precedente non si sovrascrive mai", async () => {
  const { quarantine } = await import("../src/fsutil.js");
  const dir = await mkdtemp(join(tmpdir(), "salotto-q-"));
  try {
    const f = join(dir, "sites.json");
    await writeFile(f, "uno");
    const ops = { copyFile: (await import("node:fs/promises")).copyFile, now: () => new Date("2026-03-04T05:06:07Z") };
    const a = await quarantine(f, ops);
    assert.match(a, /sites\.json\.rovinato-20260304-050607$/);
    await writeFile(f, "due"); // stesso secondo, stesso nome: non si sovrascrive
    const b = await quarantine(f, ops);
    assert.match(b, /rovinato-20260304-050607-2$/);
    assert.equal(await readFile(a, "utf8"), "uno");
    assert.equal(await readFile(b, "utf8"), "due");
    // anche una copia già presente con il vecchio nome fisso non viene toccata
    await writeFile(`${f}.rovinato`, "antica");
    await quarantine(f, ops);
    assert.equal(await readFile(`${f}.rovinato`, "utf8"), "antica");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("quarantena fallita: l'originale NON viene sostituito dai valori predefiniti, e si segnala", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-q-"));
  const orig = console.error;
  const logs: string[] = [];
  console.error = (m: string) => void logs.push(String(m));
  try {
    const failing = { copyFile: async () => { throw Object.assign(new Error("disco pieno"), { code: "ENOSPC" }); }, now: () => new Date() };
    const sf = join(dir, "sites.json");
    await writeFile(sf, '[{"id":"a"');
    const st = new SiteStore(sf, failing);
    await st.load();
    assert.ok(st.list().length > 0, "in memoria si lavora con i valori iniziali");
    await st.add({ name: "Nuovo", url: "https://nuovo.example.it" });
    assert.equal(await readFile(sf, "utf8"), '[{"id":"a"', "il file originale è intatto");

    const setf = join(dir, "settings.json");
    await writeFile(setf, '{"sensitivity": 9, "bac');
    const se = new SettingsStore(setf, failing);
    await se.load();
    await se.update({ sensitivity: 3 });
    assert.equal(se.get().sensitivity, 3);
    assert.equal(await readFile(setf, "utf8"), '{"sensitivity": 9, "bac', "intatto");

    const df = join(dir, "devices.json");
    await writeFile(df, "{rotto");
    const { DeviceStore } = await import("../src/devices.js");
    const dv = new DeviceStore(df, join(dir, "local.token"), failing);
    await dv.load();
    assert.equal(dv.phones().length, 0);
    assert.equal(await readFile(df, "utf8"), "{rotto", "intatto");
    assert.ok(logs.some((l) => l.includes("COPIA NON RIUSCITA")));
  } finally {
    console.error = orig;
    await rm(dir, { recursive: true, force: true });
  }
});

test("devices.json valido ma con voci non valide: copia datata prima di scartarle e riscrivere", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-dv-"));
  const orig = console.error;
  console.error = () => {};
  try {
    const { DeviceStore } = await import("../src/devices.js");
    const df = join(dir, "devices.json");
    const text = JSON.stringify({ devices: [{ id: "a", name: "x", kind: "root", tokenHash: "zz" }, 5, null] });
    await writeFile(df, text);
    const s = new DeviceStore(df, join(dir, "local.token"));
    await s.load();
    assert.equal(s.list().length, 1, "solo Questo PC");
    assert.equal(await onlyCopy(df), text, "la copia ha il contenuto originale");
    assert.ok(!(await readFile(df, "utf8")).includes('"root"'), "il file riscritto non ha più le voci scartate");
    // Un file tutto valido non genera copie
    const s2 = new DeviceStore(df, join(dir, "local.token"));
    await s2.load();
    assert.equal((await copies(df)).length, 1);
    // Copia impossibile: il file originale non si riscrive
    await writeFile(df, text);
    const failing = { copyFile: async () => { throw Object.assign(new Error("disco pieno"), { code: "ENOSPC" }); }, now: () => new Date() };
    const s3 = new DeviceStore(df, join(dir, "local3.token"), failing);
    await s3.load();
    assert.equal(await readFile(df, "utf8"), text);
  } finally {
    console.error = orig;
    await rm(dir, { recursive: true, force: true });
  }
});
