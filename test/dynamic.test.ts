import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discover, type DiscoveryDeps } from "../src/discovery.js";
import { ResolveCache, baseName, patternOf, resolveSite, signatureMatches, type ResolverDeps } from "../src/resolver.js";
import { SiteStore, normalizeUrl, type Site } from "../src/sites.js";
import { TldStore, orderTlds, parseTlds } from "../src/tlds.js";
import { hostsFromResults } from "../src/websearch.js";
import { iconLinks, sniffImage } from "../src/icons.js";

const site = (o: Partial<Site> = {}): Site => ({ id: "a", name: "Mio Sito", url: "https://miosito.tv", iconPath: null, order: 0, dynamic: true, signature: "Mio Sito", ...o });
const PAGE = '<html><title>Mio Sito - film</title></html>';

/** Un "web" finto: host -> pagina (o assente). */
function fakeDeps(web: Record<string, string>, extra: Partial<ResolverDeps> = {}, log: string[] = []): ResolverDeps & { log: string[] } {
  return {
    log,
    async fetchPage(url) {
      log.push(url);
      const host = new URL(url).hostname;
      const text = web[host];
      return text === undefined ? null : { status: 200, finalUrl: url, text };
    },
    discovery: (page): DiscoveryDeps => ({
      dns: async (h) => (h in web || h.endsWith(".dns") ? ["93.184.216.34"] : []),
      tcp: async () => true,
      page,
    }),
    webSearch: async () => [],
    tlds: () => ["com", "net", "to", "cc", "xyz"],
    ...extra,
  };
}

test("normalizeUrl", () => {
  assert.equal(normalizeUrl("example.com"), "https://example.com");
  assert.equal(normalizeUrl("  http://a.it/x/ "), "http://a.it/x");
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
  assert.equal(normalizeUrl("file:///etc/passwd"), null);
  assert.equal(normalizeUrl("due parole"), null);
  assert.equal(normalizeUrl("senzapunto"), null);
});

test("firma: titolo o testo, più parole, maiuscole indifferenti, obbligatoria", () => {
  assert.ok(signatureMatches("mio sito", PAGE));
  assert.ok(signatureMatches("altro, MIO SITO", PAGE));
  assert.ok(!signatureMatches("clone", PAGE));
  assert.ok(!signatureMatches("", PAGE));
  assert.ok(!signatureMatches("zzz", "<script>zzz</script><p>ciao</p>"), "gli script non contano");
});

test("baseName e patternOf", () => {
  assert.equal(baseName(site()), "miosito");
  assert.ok(patternOf(site()).test("miosito.cc"));
  assert.ok(patternOf(site()).test("www.miosito.xyz"));
  assert.ok(!patternOf(site()).test("miosito.evil.com"));
  assert.ok(!patternOf(site()).test("altro.com"));
  assert.ok(patternOf(site({ domainPattern: "mio[a-z]*\\.[a-z]{2,3}" })).test("miofilm.to"));
  assert.ok(patternOf(site({ domainPattern: "(" })).test("miosito.to"), "espressione rotta: ripiego sicuro");
});

test("sito statico: si apre l'indirizzo e basta", async () => {
  const r = await resolveSite(site({ dynamic: false }), fakeDeps({}));
  assert.deepEqual(r, { url: "https://miosito.tv", source: "static", changed: false });
});

test("1. l'ultimo indirizzo valido va per primo", async () => {
  const d = fakeDeps({ "miosito.tv": PAGE });
  const r = await resolveSite(site(), d);
  assert.equal(r?.source, "lastGood");
  assert.equal(r?.changed, false);
  assert.deepEqual(d.log, ["https://miosito.tv"]);
});

test("la firma sbagliata non basta: pagina diversa = rifiutata", async () => {
  const r = await resolveSite(site({ tlds: undefined } as never), fakeDeps({ "miosito.tv": "<title>Truffa</title>" }));
  assert.equal(r, null);
});

test("2. storico: più successi prima, poi il più recente", async () => {
  const log: string[] = [];
  const s = site({
    url: "https://miosito.tv",
    history: [
      { url: "https://miosito.com", successes: 2, lastSuccessAt: "2025-01-01T00:00:00Z" },
      { url: "https://miosito.net", successes: 9, lastSuccessAt: "2024-01-01T00:00:00Z" },
      { url: "https://miosito.to", successes: 2, lastSuccessAt: "2025-06-01T00:00:00Z" },
    ],
  });
  const d = fakeDeps({ "miosito.com": PAGE, "miosito.net": PAGE, "miosito.to": PAGE }, {}, log);
  const r = await resolveSite(s, d);
  assert.equal(r?.url, "https://miosito.net", "9 successi vince");
  assert.equal(r?.source, "history");
  assert.equal(r?.changed, true);
});

test("3. indirizzi di riserva; 4. pagine di riferimento", async () => {
  const web = { "miosito.cc": PAGE, "elenco.example": '<a href="https://miosito.xyz/">qui</a> <a href="https://clone.com">no</a>', "miosito.xyz": PAGE };
  let r = await resolveSite(site({ fallbackUrls: ["https://miosito.cc"] }), fakeDeps(web));
  assert.equal(r?.source, "fallback");
  r = await resolveSite(site({ referencePages: ["https://elenco.example"] }), fakeDeps(web));
  assert.equal(r?.source, "reference");
  assert.equal(r?.url, "https://miosito.xyz");
});

test("5a. scoperta con tutte le estensioni; vince la priorità, non la velocità", async () => {
  const web = { "miosito.cc": PAGE, "miosito.xyz": PAGE };
  const r = await resolveSite(site(), fakeDeps(web));
  assert.equal(r?.source, "discovery");
  assert.equal(r?.url, "https://miosito.cc", "cc viene prima di xyz nell'elenco");
});

test("5b. ricerca web, solo domini che combaciano e superano la firma", async () => {
  const web = { "miosito.pw": PAGE, "evil.com": PAGE };
  const r = await resolveSite(site(), fakeDeps(web, { webSearch: async () => ["evil.com", "miosito.pw"] }));
  assert.equal(r?.source, "search");
  assert.equal(r?.url, "https://miosito.pw");
});

test("la ricerca web che lancia errori non blocca nulla", async () => {
  const r = await resolveSite(site(), fakeDeps({}, { webSearch: async () => Promise.reject(new Error("rete")) }));
  assert.equal(r, null);
});

test("annullo: Indietro ferma la ricerca", async () => {
  const ctl = new AbortController();
  const d = fakeDeps({}, { fetchPage: () => new Promise(() => {}) });
  const p = resolveSite(site(), d, { signal: ctl.signal });
  setTimeout(() => ctl.abort(), 20);
  assert.equal(await p, null);
});

test("timeout totale", async () => {
  const d = fakeDeps({}, { fetchPage: () => new Promise(() => {}) });
  const t = Date.now();
  assert.equal(await resolveSite(site(), d, { totalMs: 80 }), null);
  assert.ok(Date.now() - t < 1000);
});

test("redirect verso dominio non ammesso: rifiutato; verso dominio ammesso: vale il nuovo", async () => {
  const redirect = (to: string): ResolverDeps => fakeDeps({}, { fetchPage: async (u) => ({ status: 200, finalUrl: u.includes("miosito.tv") ? to : u, text: PAGE }) });
  assert.equal(await resolveSite(site(), redirect("https://clone.biz/")), null);
  const r = await resolveSite(site(), redirect("https://miosito.cc/home"));
  assert.equal(r?.url, "https://miosito.cc");
  assert.equal(r?.changed, true);
});

// --- scoperta: fasi e limiti

test("scoperta: ogni fase restringe la precedente, nessuna salta", async () => {
  const calls = { dns: [] as string[], tcp: [] as string[], page: [] as string[] };
  const deps: DiscoveryDeps = {
    dns: async (h) => (calls.dns.push(h), ["a" + h]).length ? (h.endsWith(".com") || h.endsWith(".net") ? ["1.1.1.1"] : []) : [],
    tcp: async (ip) => (calls.tcp.push(ip), true),
    page: async (h) => (calls.page.push(h), h.endsWith(".com")),
  };
  const r = await discover(deps, { base: "x", tlds: ["com", "net", "org"], matches: () => true });
  assert.deepEqual(r, ["x.com"]);
  assert.equal(calls.dns.length, 3);
  assert.equal(calls.tcp.length, 2, "TCP solo su chi ha risolto");
  assert.ok(calls.page.length <= 2 && !calls.page.includes("x.org"), "pagina solo su chi ha risposto al TCP");
});

test("scoperta: rispetta la concorrenza DNS", async () => {
  let now = 0;
  let peak = 0;
  const deps: DiscoveryDeps = {
    dns: async () => {
      peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return [];
    },
    tcp: async () => true,
    page: async () => true,
  };
  await discover(deps, { base: "x", tlds: Array.from({ length: 200 }, (_, i) => `t${i}`), matches: () => true, dnsConcurrency: 7 });
  assert.ok(peak <= 7 && peak > 1, `picco ${peak}`);
});

test("scoperta: scarta i candidati che non combaciano col pattern", async () => {
  const seen: string[] = [];
  await discover({ dns: async (h) => (seen.push(h), []), tcp: async () => true, page: async () => true }, { base: "x", tlds: ["com", "evil"], matches: (h) => h.endsWith(".com") });
  assert.deepEqual(seen, ["x.com"]);
});

// --- TLD

const iana = (n: number) => "# Version 2026010100, Last Updated Thu\n" + Array.from({ length: n }, (_, i) => `TLD${i}`).join("\n") + "\nCOM\nXN--P1AI\n";

test("parseTlds: valida formato e numero minimo", () => {
  assert.equal(parseTlds(iana(600))?.list.includes("xn--p1ai"), true);
  assert.equal(parseTlds(iana(10)), null, "troppo corto");
  assert.equal(parseTlds("<html>errore</html>"), null);
  assert.equal(parseTlds("# v\nCOM\n bad domain\n".repeat(1)), null);
});

test("orderTlds: storico, comuni, poi gli altri", () => {
  const o = orderTlds(["zzz", "com", "aaa", "to", "net"], ["aaa"]);
  assert.deepEqual(o.slice(0, 3), ["aaa", "com", "net"]);
  assert.equal(o.at(-1), "zzz");
  assert.equal(new Set(o).size, o.length);
});

test("TldStore: scarica se manca, tiene la cache se il download fallisce, valida prima di sostituire", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tld-"));
  const file = join(dir, "tlds.txt");
  let calls = 0;
  const good = iana(600);
  const a = new TldStore(file, async () => (calls++, good));
  await a.init();
  assert.equal(calls, 1);
  assert.ok(a.all().length > 500);
  assert.equal((await readFile(file, "utf8")).startsWith("# Version"), true);

  // cache fresca: non riscarica
  const b = new TldStore(file, async () => (calls++, good));
  await b.init();
  assert.equal(calls, 1);

  // cache vecchia + download rotto: resta la copia
  const old = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  await utimes(file, old, old);
  const c = new TldStore(file, async () => "<html>no</html>");
  await c.init();
  assert.ok(c.all().length > 500);

  // senza cache e senza rete: lista di riserva
  const d = new TldStore(join(dir, "nuovo.txt"), async () => Promise.reject(new Error("offline")));
  await d.init();
  assert.ok(d.all().includes("com") && d.all().length < 100);
});

// --- store

test("store: aggiungi, rinomina, riordina, elimina", async () => {
  const dir = await mkdtemp(join(tmpdir(), "st-"));
  const st = new SiteStore(join(dir, "sites.json"));
  await st.load();
  const n = st.list().length;
  const s = await st.add({ name: "Nuovo", url: "https://nuovo.it" });
  assert.equal(st.list().at(-1)?.id, s.id);
  await st.update(s.id, { name: "Rinominato" });
  assert.equal(st.get(s.id)?.name, "Rinominato");
  const ids = st.list().map((x) => x.id).reverse();
  await st.reorder(ids);
  assert.equal(st.list()[0]!.id, ids[0]);
  await st.remove(s.id);
  assert.equal(st.list().length, n);
  assert.deepEqual(st.list().map((x) => x.order), [...st.list().keys()]);
});

test("store: storico con conteggio, ordinamento e tetto di 20", async () => {
  const dir = await mkdtemp(join(tmpdir(), "st-"));
  const st = new SiteStore(join(dir, "sites.json"));
  await st.load();
  const s = await st.add({ name: "D", url: "https://d.com", dynamic: true });
  await st.recordSuccess(s.id, "https://d.com", new Date("2025-01-01"));
  await st.recordSuccess(s.id, "https://d.com", new Date("2025-01-02"));
  await st.recordSuccess(s.id, "https://d.net", new Date("2025-01-03"));
  const h = st.get(s.id)!.history!;
  assert.deepEqual(h.map((e) => [e.url, e.successes]), [["https://d.com", 2], ["https://d.net", 1]]);
  assert.equal(st.get(s.id)!.lastGoodUrl, "https://d.net");
  for (let i = 0; i < 30; i++) await st.recordSuccess(s.id, `https://x${i}.com`, new Date(2025, 1, 1 + i % 28));
  assert.equal(st.get(s.id)!.history!.length, 20);
  assert.ok(st.get(s.id)!.history!.some((e) => e.url === "https://d.com"), "chi ha più successi resta");
  await st.clearHistory(s.id);
  assert.equal(st.get(s.id)!.history, undefined);
});

test("cache di risoluzione: 10 minuti", () => {
  const c = new ResolveCache();
  c.set("a", "https://x.it", 1000);
  assert.equal(c.get("a", 1000 + 9 * 60_000), "https://x.it");
  assert.equal(c.get("a", 1000 + 11 * 60_000), undefined);
});

test("ricerca web: estrae gli host dai risultati", () => {
  const html = '<a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.miosito.cc%2Ffilm&rut=x">Mio</a> https://altro.com/x';
  assert.deepEqual(hostsFromResults(html).slice(0, 2), ["miosito.cc", "altro.com"]);
});

test("icone: formato dai byte, link dichiarati, niente SVG", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  assert.equal(sniffImage(png)?.ext, "png");
  assert.equal(sniffImage(Buffer.from("<svg xmlns=...>".padEnd(40))), null);
  const html = '<link rel="icon" href="/f.ico"><link rel="apple-touch-icon" sizes="180x180" href="/a.png"><link rel="icon" href="/x.svg">';
  assert.deepEqual(iconLinks(html, "https://s.it/"), ["https://s.it/a.png", "https://s.it/f.ico"]);
});

// --- istanza unica
import { acquireLock } from "../src/instance.js";
import { spawn } from "node:child_process";

test("lock: il secondo prende atto del primo; lock vecchio si ignora; release libera", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lock-"));
  const f = join(dir, "salotto.lock");
  const a = await acquireLock(f, 999_999_001);
  assert.ok(a.ok);
  // finto "salotto" vivo: un processo che ha "salotto" nella riga di comando
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)", "salotto"], { stdio: "ignore" });
  try {
    await writeFile(f, String(child.pid));
    const b = await acquireLock(f, process.pid);
    assert.deepEqual(b.ok, false);
    assert.equal(!b.ok && b.pid, child.pid);
  } finally {
    child.kill();
  }
  await new Promise((r) => setTimeout(r, 100));
  await writeFile(f, "999999999"); // pid inesistente
  const c = await acquireLock(f, process.pid);
  assert.ok(c.ok, "lock vecchio ignorato");
  if (c.ok) await c.release();
  const d = await acquireLock(f, process.pid);
  assert.ok(d.ok, "dopo release si può riprendere");
  if (d.ok) await d.release();
});
