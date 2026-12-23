// Identità del Chrome, contro un finto server DevTools che si comporta come Chrome vero:
// scrive DevToolsActivePort nel proprio profilo SOLO se è partito con --remote-debugging-port=0 (con una porta fissa
// Chrome vero non lo scrive), sceglie lui la porta, e Browser.getBrowserCommandLine fallisce senza --enable-automation.
// Il confronto con un Chrome reale sta in chrome-real.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdtemp, mkdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { ensureChrome, parseActivePort, parseCmdline, prepareProfile, profileUser, quitChrome, resolveProfile, sameBrowser, verifyBrowser, watchChrome, type BrowserSite, type ChromeCheckError } from "../src/chrome.js";
import { assertMode, onlyOn } from "./helpers.js";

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
    await assertMode(elsewhere, 0o755, "la cartella fuori non è stata toccata");
    // Profilo normale: creato 0700, e il file della porta vecchio viene tolto.
    const fresh = join(t.data, "nuovo-profilo");
    const real = await prepareProfile({ profile: fresh, dataDir: t.data });
    await assertMode(real, 0o700);
    await writeFile(join(real, "DevToolsActivePort"), "1\n/devtools/browser/x");
    await chmod(real, 0o755);
    await prepareProfile({ profile: fresh, dataDir: t.data });
    await assertMode(real, 0o700);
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

// ---- Quarto controllo: profilo validato prima di creare, profilo già in uso, porta lenta, controllo sempre attivo ----

/** Un processo vivo che "tiene" il profilo come farebbe Chrome: argomenti con --user-data-dir e SingletonLock `<computer>-<pid>`. */
async function holdProfile(profile: string, args: string[]): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", ...args], { stdio: "ignore" });
  await new Promise((r) => child.once("spawn", r));
  await symlink(`${hostname()}-${child.pid}`, join(profile, "SingletonLock"));
  return child;
}
/**
 * Come sopra, ma con il titolo riscritto come fa google-chrome-stable: in /proc/<pid>/cmdline c'è UNA sola stringa con gli
 * argomenti separati da spazi, non da NUL. (`cat` senza argomenti resta in attesa e tiene vivo il processo.)
 */
async function holdProfileLikeChrome(profile: string, args: string[]): Promise<ChildProcess> {
  const child = spawn("cat", [], { argv0: ["/opt/google/chrome/chrome", ...args, "about:blank"].join(" "), stdio: ["pipe", "ignore", "ignore"] });
  await new Promise((r) => child.once("spawn", r));
  await symlink(`${hostname()}-${child.pid}`, join(profile, "SingletonLock"));
  return child;
}
const exited = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;

test("profilo: percorso esterno, relativo che esce o uguale alla cartella dati → rifiutato PRIMA di creare o cambiare permessi", async () => {
  const base = await mkdtemp(join(tmpdir(), "salotto-a-"));
  try {
    const outside = join(base, "fuori");
    await mkdir(outside, { mode: 0o755 });
    await chmod(outside, 0o755);
    // Cartella dati che non esiste ancora: con un profilo sbagliato non deve nascere.
    const data = join(base, "dati");
    for (const profile of [join(outside, "profilo"), "../fuori/profilo", "../fuori", data, ".", "", join(data, "sotto", "..")]) {
      await assert.rejects(prepareProfile({ profile, dataDir: data }), /non sta dentro/, profile);
      await assert.rejects(stat(data), /ENOENT/, `cartella dati creata con ${profile}`);
      await assert.rejects(stat(join(outside, "profilo")), /ENOENT/, `profilo esterno creato con ${profile}`);
      await assertMode(outside, 0o755, `permessi cambiati fuori con ${profile}`);
    }
    // Cartella dati che esiste già (0755): profilo sbagliato → permessi della cartella dati invariati.
    await mkdir(data, { mode: 0o755 });
    await chmod(data, 0o755);
    for (const profile of ["../fuori/profilo", data, "."]) {
      await assert.rejects(prepareProfile({ profile, dataDir: data }), /non sta dentro/, profile);
      await assertMode(data, 0o755, `permessi della cartella dati cambiati con ${profile}`);
    }
    // Un collegamento dentro la cartella dati che porta fuori: anche un sotto-percorso ancora da creare è rifiutato.
    await symlink(outside, join(data, "scorciatoia"));
    await assert.rejects(prepareProfile({ profile: join(data, "scorciatoia", "nuovo"), dataDir: data }), /non sta dentro/);
    await assert.rejects(stat(join(outside, "nuovo")));
    await assertMode(data, 0o755);
    // Cartella dati relativa: rifiutata (non si risolve mai rispetto alla cartella corrente).
    await assert.rejects(prepareProfile({ profile: "chrome-profile", dataDir: "dati-relativi" }), /assoluto/);
    await assert.rejects(stat(join(process.cwd(), "dati-relativi")));
    // Profilo relativo buono: nasce dentro la cartella dati, non nella cartella corrente.
    const real = await prepareProfile({ profile: "chrome-profile", dataDir: data });
    assert.equal(real, join(await realpath(data), "chrome-profile"));
    await assertMode(real, 0o700);
    await assertMode(data, 0o700, "solo ora la cartella dati diventa privata");
    await assert.rejects(stat(join(process.cwd(), "chrome-profile")));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("porta lenta: un timeout non è un Chrome morto, si riprova con un'attesa più lunga; tutto entro il tempo massimo", async () => {
  const t = await setup();
  const delay = { ms: 250 };
  const http = createServer((req, res) => {
    if (req.url !== "/json/version") return void res.writeHead(404).end();
    if (delay.ms < 0) return; // non risponde mai
    setTimeout(() => res.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/lento-1` })), delay.ms);
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  try {
    await writeFile(join(t.profile, "DevToolsActivePort"), `${port}\n/devtools/browser/lento-1`);
    const site: BrowserSite = { ...t.site, timeouts: [100, 400, 800], budgetMs: 2000 };
    assert.ok(await verifyBrowser(site, 1), "risponde dopo 250 ms: il secondo tentativo (400 ms) lo trova");
    // Non risponde mai: errore "lenta" (non "vecchio"), entro il tempo massimo anche con molti tentativi.
    delay.ms = -1;
    const started = Date.now();
    await assert.rejects(verifyBrowser({ ...site, budgetMs: 600 }, 25), (e: ChromeCheckError) => e.kind === "slow" && /non risponde in tempo/.test(e.message));
    assert.ok(Date.now() - started < 1500, `durata ${Date.now() - started} ms`);
  } finally { http.closeAllConnections?.(); http.close(); await t.done(); }
});

test("profilo in uso da un processo vivo: DevToolsActivePort non si cancella; lock di un processo morto sì", async () => {
  const t = await setup();
  const real = await realpath(t.profile);
  const holder = await holdProfile(real, [`--user-data-dir=${real}`, "--remote-debugging-port=0"]);
  try {
    await writeFile(join(real, "DevToolsActivePort"), "1\n/devtools/browser/x");
    assert.equal((await profileUser(real))?.pid, holder.pid);
    await prepareProfile(t.site);
    assert.ok(await stat(join(real, "DevToolsActivePort")), "file conservato finché il profilo è tenuto da un processo vivo");
    holder.kill();
    await new Promise((r) => holder.once("exit", r));
    assert.equal(await profileUser(real), null, "lock di un processo morto: nessuno lo tiene");
    await prepareProfile(t.site);
    await assert.rejects(stat(join(real, "DevToolsActivePort")));
  } finally { holder.kill(); await t.done(); }
});

test("migrazione: profilo tenuto dal Chrome nostro (porta 0) ma non verificabile → nessun secondo Chrome, errore chiaro", async () => {
  const t = await setup();
  const mod = await import("../src/chrome.js");
  const real = await realpath(t.profile);
  const holder = await holdProfile(real, [`--user-data-dir=${real}`, "--remote-debugging-port=0"]);
  let launched = 0;
  try {
    assert.equal(await ensureChrome({ ...t.site, budgetMs: 500 }, async () => void launched++, 2, 300), false);
    assert.equal(launched, 0, "nessun secondo Chrome");
    assert.match(mod.lastChromeError ?? "", /Chiudi Chrome di Salotto e riavvia/);
    assert.ok(!exited(holder), "il processo non è stato toccato");
    // Un processo che usa un ALTRO profilo (non esattamente il nostro) non si chiude mai: solo il messaggio.
    holder.kill();
    await new Promise((r) => holder.once("exit", r));
    await rm(join(real, "SingletonLock"));
    const other = await holdProfile(real, [`--user-data-dir=${real}-altro`]);
    try {
      assert.equal(await ensureChrome({ ...t.site, budgetMs: 500 }, async () => void launched++, 2, 300), false);
      assert.equal(launched, 0);
      assert.match(mod.lastChromeError ?? "", /Chiudi Chrome di Salotto e riavvia/);
      assert.ok(!exited(other));
    } finally { other.kill(); }
  } finally { holder.kill(); await t.done(); }
});

test("migrazione: il Chrome di una versione precedente (profilo dedicato, niente porta 0) si chiude e si rilancia", { skip: onlyOn(["linux"], "le versioni precedenti di Salotto esistevano solo su Linux; la chiusura usa SIGTERM") }, async () => {
  const t = await setup();
  const mod = await import("../src/chrome.js");
  const real = await realpath(t.profile);
  const old = await holdProfile(real, [`--user-data-dir=${real}`, "--remote-debugging-port=9222"]);
  let c: Fake | undefined;
  try {
    const ok = await ensureChrome({ ...t.site, budgetMs: 1000 }, async () => {
      // Salotto considera chiuso anche un processo già morto ma non ancora raccolto (zombie): Node segnala l'uscita
      // un istante dopo. Si aspetta quell'istante (al massimo 1 s) prima di controllare: prima la prova falliva a volte.
      if (!exited(old)) await Promise.race([new Promise((r) => old.once("exit", r)), new Promise((r) => setTimeout(r, 1000))]);
      assert.ok(exited(old) || old.killed || !(await profileUser(real)), "si lancia solo dopo la chiusura del vecchio");
      c = await startFake("nuovo-4444", t.profile, 0);
    }, 5, 3000);
    assert.equal(ok, true, mod.lastChromeError ?? "");
    await new Promise((r) => (exited(old) ? r(null) : old.once("exit", r)));
    assert.equal(old.signalCode, "SIGTERM");
  } finally { old.kill(); await c?.stop(); await t.done(); }
});

test("controllo continuo: parte anche se il primo tentativo fallisce, e il recupero arriva senza riavviare", async () => {
  const t = await setup();
  const seen: Array<[boolean, string | null]> = [];
  let c: Fake | undefined;
  let launches = 0;
  const stop = watchChrome((ok, why) => seen.push([ok, why]), {
    // Il primo avvio non parte affatto: nel codice vero il processo che esce chiude subito l'attesa dell'avvio lento.
    site: { ...t.site, budgetMs: 300, startupGraceMs: 0 },
    everyMs: 50,
    launch: async () => {
      if (++launches >= 2) c = await startFake("ripreso-5555", t.profile, 0); // il primo avvio fallisce
    },
  });
  try {
    for (let i = 0; i < 100 && !seen.some(([ok]) => ok); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(seen[0]?.[0], false, "primo tentativo fallito");
    assert.deepEqual(seen.at(-1), [true, null], "recuperato da solo");
  } finally { stop(); await c?.stop(); await t.done(); }
});

test("argomenti di un processo: separati da NUL, oppure una sola stringa con spazi (titolo riscritto da Chrome vero)", () => {
  assert.deepEqual(parseCmdline("/x/chrome\0--user-data-dir=/a b\0--foo\0"), { args: ["/x/chrome", "--user-data-dir=/a b", "--foo"], title: null });
  const t = "/x/chrome --user-data-dir=/a --remote-debugging-port=0 about:blank";
  assert.deepEqual(parseCmdline(`${t}\0\0\0`), { args: t.split(" "), title: t });
  assert.deepEqual(parseCmdline("/x/chrome\0"), { args: ["/x/chrome"], title: null });
});

test("google-chrome-stable: il profilo in uso si riconosce anche col titolo riscritto (una stringa con spazi)", { skip: process.platform === "linux" ? false : "solo Linux" }, async () => {
  const t = await setup();
  const mod = await import("../src/chrome.js");
  let launched = 0;
  const gone = (p: ChildProcess) => new Promise((r) => (exited(p) ? r(null) : p.once("exit", r)));
  try {
    for (const name of ["chrome-profile", "profilo con spazi"]) {
      const dir = join(t.data, name);
      await mkdir(dir, { recursive: true });
      const real = await realpath(dir);
      const site: BrowserSite = { ...t.site, profile: dir, budgetMs: 500 };
      const lock = join(real, "SingletonLock");
      // Nostro, porta 0, non verificabile: solo il messaggio, nessun secondo Chrome, file della porta non toccato.
      const held = await holdProfileLikeChrome(real, [`--user-data-dir=${real}`, "--remote-debugging-port=0"]);
      try {
        const u = await profileUser(real);
        assert.equal(u?.pid, held.pid, name);
        assert.equal(u?.ours, true, name);
        assert.equal(await ensureChrome(site, async () => void launched++, 2, 300), false);
        assert.match(mod.lastChromeError ?? "", /Chiudi Chrome di Salotto e riavvia/);
        assert.ok(!exited(held), "non toccato");
      } finally { held.kill(); await gone(held); await rm(lock, { force: true }); }
      // Altri profili (relativo, vicino di nome, due volte): in uso, ma mai considerati nostri.
      for (const args of [["--user-data-dir=chrome-profile"], [`--user-data-dir=${real}-altro`], [`--user-data-dir=${real}`, "--user-data-dir=/altro"]]) {
        const other = await holdProfileLikeChrome(real, args);
        try { assert.deepEqual({ pid: other.pid, ours: false }, await profileUser(real).then((u) => ({ pid: u?.pid, ours: u?.ours })), args.join(" ")); }
        finally { other.kill(); await gone(other); await rm(lock, { force: true }); }
      }
      // Versione precedente (porta fissa): si chiude con SIGTERM e si rilancia.
      const old = await holdProfileLikeChrome(real, [`--user-data-dir=${real}`, "--remote-debugging-port=9222"]);
      let c: Fake | undefined;
      try {
        assert.equal(await ensureChrome({ ...site, budgetMs: 1000 }, async () => { c = await startFake("nuovo-6666", real, 0); }, 5, 3000), true, mod.lastChromeError ?? "");
        await gone(old);
        assert.equal(old.signalCode, "SIGTERM");
      } finally { old.kill(); await c?.stop(); }
    }
    // Un processo che non apre profili Chrome (pid riusato): il lock è vecchio. Vale anche per un Chrome senza --user-data-dir.
    const real = await realpath(t.profile);
    await rm(join(real, "SingletonLock"), { force: true });
    const p = await holdProfileLikeChrome(real, ["--type=altro"]);
    try { assert.equal(await profileUser(real), null); } finally { p.kill(); }
    assert.equal(launched, 0);
  } finally { await t.done(); }
});

test("avvio lento: finché Chrome è in avvio non se ne lancia un secondo e non si dice di chiuderlo; poi risponde", async () => {
  const t = await setup();
  const mod = await import("../src/chrome.js");
  const site = { ...t.site, budgetMs: 300, startupGraceMs: 5_000 };
  let launched = 0;
  let c: Fake | undefined;
  try {
    // Il lanciatore parte ma Chrome non ha ancora scritto il file (PC appena acceso).
    assert.equal(await ensureChrome(site, async () => void launched++, 2, 300), false);
    assert.match(mod.lastChromeError ?? "", /non ha risposto entro .* dall'avvio .*riprovo da solo/);
    assert.equal(await ensureChrome(site, async () => void launched++, 2, 300), false);
    assert.match(mod.lastChromeError ?? "", /in avvio da \d+ s e non risponde ancora: riprovo da solo/);
    assert.doesNotMatch(mod.lastChromeError ?? "", /Chiudi Chrome/);
    assert.equal(launched, 1, "nessun secondo Chrome durante l'avvio");
    // Chrome finalmente pronto: al controllo dopo, tutto a posto, sempre senza rilanciare.
    c = await startFake("lento-7777", t.profile, 0);
    assert.equal(await ensureChrome(site, async () => void launched++, 2, 300), true);
    assert.equal(launched, 1);
  } finally { await c?.stop(); await t.done(); }
});

test("avvio lento: l'attesa dopo il lancio è con controlli ripetuti (un file che arriva dopo 1,5 s passa)", async () => {
  const t = await setup();
  let c: Fake | undefined;
  try {
    const t0 = Date.now();
    const ok = await ensureChrome({ ...t.site, budgetMs: 5_000 }, async () => { setTimeout(async () => { c = await startFake("tardi-8888", t.profile, 0); }, 1_500); }, 100, 300);
    assert.equal(ok, true);
    assert.ok(Date.now() - t0 >= 1_400, "ha aspettato il file, non una sola lettura");
  } finally { await c?.stop(); await t.done(); }
});
