// Aggiornamento dalle impostazioni TV. git, npm e systemctl simulati; in fondo git vero su repository temporanei.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const tmp = mkdtempSync(join(tmpdir(), "salotto-upd-"));
process.env.SALOTTO_DIR = join(tmp, "dati");
process.env.SALOTTO_NO_CHROME = "1";
after(() => rmSync(tmp, { recursive: true, force: true }));

const { GIT, NODE, NPM, STAGE, SYSTEMCTL, Updater, cleanEnv, explain, runner, serviceUnit } = await import("../src/update.js");
const { linuxService } = await import("../src/platform/linux.js");
const { platform } = await import("../src/platform/index.js");
// Configurazione globale di git vuota (al posto di /dev/null, che git su Windows non accetta come NUL).
const emptyConfig = join(tmp, "gitconfig-vuoto");
writeFileSync(emptyConfig, "");
const { darwinService } = await import("../src/platform/darwin.js");
const { win32Service, RESTART_EXIT } = await import("../src/platform/win32.js");
type ServiceControl = import("../src/platform/types.js").ServiceControl;
type Runner = import("../src/update.js").Runner;

const A = "a".repeat(40);
const B = "b".repeat(40);
let seq = 0;

interface Fake { service?: ServiceControl; exit?: (code: number) => void; dirty?: boolean; lock?: boolean; count?: number; ahead?: number; fail?: "fetch" | "pull" | "npm" | "restart" | "sigterm" | "bus"; unit?: string | null; detached?: boolean; node?: string }
function fake(o: Fake = {}) {
  const root = join(tmp, `finto-${seq++}`);
  mkdirSync(join(root, "node_modules"), { recursive: true });
  writeFileSync(join(root, "node_modules", "versione"), "vecchia");
  const marker = join(root, "dati", "aggiornamento.json");
  const calls: string[] = [];
  const npmCwd: string[] = [];
  let head = A;
  let markerAtRestart = "";
  const boom = (stderr: string) => Object.assign(new Error("Command failed"), { stderr });
  const run: Runner = async (bin, args, { cwd }) => {
    const c = `${bin} ${args.join(" ")}`;
    calls.push(c);
    if (bin === "schtasks.exe") return "";
    if (bin === "/bin/launchctl") {
      if (args[0] === "kickstart") markerAtRestart = readFileSync(marker, "utf8");
      return "";
    }
    if (bin === SYSTEMCTL) {
      if (args.includes("show") && o.fail === "bus") throw boom("Failed to connect to bus");
      if (args.includes("restart")) {
        markerAtRestart = readFileSync(marker, "utf8");
        if (o.fail === "restart") throw boom("Failed to restart");
        if (o.fail === "sigterm") throw Object.assign(new Error("Command failed"), { killed: false, signal: "SIGTERM", stderr: "" });
      }
      return "";
    }
    if (bin === NODE) {
      if (args[0] === "--version") return `${o.node ?? "v22.1.0"}\n`;
      npmCwd.push(cwd);
      if (o.fail === "npm") throw boom("npm error code E404\nnpm error 404 Not Found");
      mkdirSync(join(cwd, "node_modules"));
      writeFileSync(join(cwd, "node_modules", "versione"), "nuova");
      return "";
    }
    assert.equal(bin, GIT);
    switch (args[0]) {
      case "status": return o.dirty ? " M src/x.ts\n" : "";
      case "symbolic-ref": if (o.detached) throw boom(""); return "v1-2\n";
      case "rev-parse": return `${args[1] === "HEAD" ? head : B}\n`;
      case "fetch": if (o.fail === "fetch") throw boom("fatal: unable to access 'https://utente:segreto@example.com/': rete assente"); return "";
      case "rev-list": return `${args[2]!.startsWith("HEAD..") ? (o.count ?? 2) : (o.ahead ?? 0)}\n`;
      case "log": return "Secondo\nPrimo\n";
      case "diff": return o.lock ? "package-lock.json\n" : "";
      case "ls-tree": return "package.json\npackage-lock.json\n";
      case "show": return "{}\n";
      case "pull": if (o.fail === "pull") throw boom("fatal: Not possible to fast-forward, aborting."); head = B; return "";
    }
    throw new Error(`comando git non previsto: ${c}`);
  };
  const up = new Updater({ root, marker, run, service: o.service ?? linuxService, exit: o.exit, unit: () => (o.unit === undefined ? "salotto.service" : o.unit), restartDelayMs: 0, restartTimeoutMs: o.fail === "sigterm" ? 60 : 5 });
  // Il timer del riavvio non tiene vivo il processo: nelle prove lo si fa qui.
  const settle = async () => { const k = setInterval(() => {}, 5); try { await up.done; } finally { clearInterval(k); } };
  return {
    up, root, marker, calls, npmCwd,
    deps: () => readFileSync(join(root, "node_modules", "versione"), "utf8"),
    markerAtRestart: () => markerAtRestart,
    check: async () => { assert.equal(up.check(), true); await settle(); return up.state(); },
    apply: async () => { assert.equal(up.start(up.state().target), "ok"); await settle(); return up.state(); },
    step: (id: string) => up.state().steps.find((s) => s.id === id)!.state,
  };
}

test("aggiorna: la ricerca mostra numero e titoli e non installa nulla", async () => {
  const f = fake();
  const s = await f.check();
  assert.equal(s.phase, "ready");
  assert.equal(s.count, 2);
  assert.deepEqual(s.commits, ["Secondo", "Primo"]);
  assert.equal(s.target, B);
  assert.ok(f.calls.includes(`${GIT} fetch --quiet --no-tags origin +refs/heads/v1-2:refs/remotes/origin/v1-2`), "solo origin, solo il branch attuale");
  assert.ok(!f.calls.some((c) => / pull | ci |restart/.test(c)));
});

test("aggiorna: riuscito senza package-lock cambiato = pull --ff-only, niente npm, riavvio", async () => {
  const f = fake();
  await f.check();
  await f.apply();
  assert.ok(f.calls.includes(`${GIT} pull --ff-only --quiet . ${B}`), "si installa il commit confermato");
  assert.equal(f.step("dipendenze"), "skip");
  assert.equal(f.step("applica"), "ok");
  assert.deepEqual(f.npmCwd, []);
  assert.ok(f.calls.includes(`${SYSTEMCTL} --user restart --no-block salotto.service`));
  assert.deepEqual(JSON.parse(f.markerAtRestart()), { target: B, count: 2 }, "l'esito è scritto prima del riavvio");
  assert.ok(!f.calls.some((c) => /git (merge|reset|checkout|switch|rebase|stash|clean)\b/.test(c)));
});

test("aggiorna: package-lock cambiato = npm ci col Node di sistema, a parte, prima del pull", async () => {
  const f = fake({ lock: true });
  await f.check();
  await f.apply();
  const npm = f.calls.findIndex((c) => c.startsWith(`${NODE} ${NPM} ci`));
  assert.ok(npm > 0 && npm < f.calls.findIndex((c) => c.includes(" pull ")));
  assert.deepEqual(f.npmCwd, [join(f.root, STAGE)]);
  assert.equal(f.deps(), "nuova");
  assert.ok(!existsSync(join(f.root, STAGE)));
});

test("aggiorna: modifiche locali, branch staccato, servizio assente o bus muto = non parte nemmeno il fetch", async () => {
  for (const [o, re] of [[{ dirty: true }, /modifiche locali/], [{ detached: true }, /non è su un branch/], [{ unit: null }, /come servizio/], [{ fail: "bus" }, /connect to bus/]] as Array<[Fake, RegExp]>) {
    const f = fake(o);
    const s = await f.check();
    assert.equal(s.phase, "failed");
    assert.match(s.error, re);
    assert.equal(f.step("cartella"), "fail");
    assert.equal(f.up.start(B), "stale");
    assert.ok(!f.calls.some((c) => / fetch | pull /.test(c)));
  }
});

test("aggiorna: nessuna novità, commit solo locali e rete assente", async () => {
  assert.equal((await fake({ count: 0 }).check()).phase, "uptodate");
  const div = await fake({ ahead: 1 }).check();
  assert.equal(div.phase, "failed");
  assert.match(div.error, /aggiornamento a mano/);
  const net = await fake({ fail: "fetch" }).check();
  assert.match(net.error, /rete assente/);
  assert.ok(!net.error.includes("segreto"), "niente credenziali sulla TV");
});

test("aggiorna: se un passo fallisce resta tutto com'era e non si riavvia", async () => {
  for (const [o, id] of [[{ lock: true, fail: "npm" }, "dipendenze"], [{ lock: true, node: "v20.0.0" }, "dipendenze"], [{ lock: true, fail: "pull" }, "applica"], [{ fail: "pull" }, "applica"]] as Array<[Fake, string]>) {
    const f = fake(o);
    await f.check();
    const s = await f.apply();
    assert.equal(s.phase, "failed");
    assert.equal(f.step(id), "fail");
    assert.equal(f.step("riavvio"), "todo");
    assert.match(s.error, /Nulla è cambiato/);
    assert.equal(f.deps(), "vecchia");
    assert.ok(!existsSync(join(f.root, STAGE)));
    assert.ok(!f.calls.some((c) => c.includes(" restart ")));
  }
});

test("aggiorna: riavvio non riuscito o mai avvenuto = errore chiaro, nessun esito in sospeso", async () => {
  for (const o of [{ fail: "restart" }, {}] as Fake[]) {
    const f = fake(o);
    await f.check();
    const s = await f.apply();
    assert.equal(s.phase, "failed");
    assert.match(s.error, /Versione nuova installata, ma il riavvio non è riuscito/);
    assert.ok(!existsSync(f.marker));
  }
});

test("aggiorna: systemctl fermato insieme al servizio = riavvio iniziato, l'esito resta scritto", async () => {
  const f = fake({ fail: "sigterm" });
  await f.check();
  f.up.start(B);
  const k = setInterval(() => {}, 5);
  while (!f.markerAtRestart()) await new Promise((r) => setTimeout(r, 2));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(f.up.state().phase, "restarting");
  assert.ok(existsSync(f.marker));
  await f.up.done;
  clearInterval(k);
});

test("aggiorna: uno alla volta, e solo il commit mostrato", async () => {
  const f = fake();
  assert.equal(f.up.start(B), "stale", "senza ricerca non si installa");
  f.up.check();
  assert.equal(f.up.check(), false);
  assert.equal(f.up.start(B), "busy");
  await f.up.done;
  for (const t of [A, "", undefined, null, "--help"]) assert.equal(f.up.start(t), "stale");
});

test("aggiorna: dopo il riavvio l'esito si legge una volta sola", async () => {
  const f = fake();
  mkdirSync(join(f.root, "dati"));
  writeFileSync(f.marker, JSON.stringify({ target: A, count: 3 }));
  await f.up.load();
  assert.equal(f.up.state().phase, "done");
  assert.match(f.up.takeNotice()!, /aggiornato: 3 modifiche/);
  assert.equal(f.up.takeNotice(), null);
  assert.ok(!existsSync(f.marker));
  writeFileSync(f.marker, JSON.stringify({ target: B, count: 3 }));
  await f.up.load();
  assert.match(f.up.takeNotice()!, /non è quella attesa/);
  writeFileSync(f.marker, "{rotto");
  await f.up.load();
  assert.equal(f.up.takeNotice(), null);
});

test("aggiorna: ambiente pulito, servizio riconosciuto, errori leggibili", () => {
  const e = cleanEnv({ PATH: "/home/x/fnm/bin", GIT_DIR: "/altro", NODE_OPTIONS: "--require x", npm_config_registry: "x", HOME: "/home/x" });
  assert.deepEqual(e, { PATH: platform().tools().path, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", HOME: "/home/x" });
  if (process.platform === "linux") assert.equal(e.PATH, "/usr/bin:/usr/local/bin:/bin", "Linux: invariato");
  assert.equal(serviceUnit("0::/user.slice/app.slice/salotto.service\n"), "salotto.service");
  assert.equal(serviceUnit("0::/user.slice/app.slice/app-gnome-terminal.scope\n"), null);
  assert.equal(explain({ killed: true, stderr: "x" }), "tempo scaduto");
  assert.equal(explain({ stderr: "npm error code E404\nnpm error 404 Not Found" }), "npm error 404 Not Found");
});

test("aggiorna: git vero su cloni temporanei (avanti veloce, conflitto con un file non tracciato, modifiche locali)", async () => {
  const base = join(tmp, "vero");
  mkdirSync(base);
  const g = (cwd: string, ...a: string[]) => execFileSync(GIT, ["-c", "user.name=Prova", "-c", "user.email=prova@example.com", ...a], { cwd, encoding: "utf8", env: { ...cleanEnv(), GIT_CONFIG_GLOBAL: emptyConfig } }).trim();
  const src = join(base, "autore");
  const origin = join(base, "origin.git");
  const pc = join(base, "pc");
  mkdirSync(src);
  g(src, "init", "-q", "-b", "v1-2");
  const commit = (file: string, text: string, title: string) => (writeFileSync(join(src, file), text), g(src, "add", file), g(src, "commit", "-q", "-m", title));
  commit("package-lock.json", "{}", "Inizio");
  g(base, "clone", "-q", "--bare", src, origin);
  g(base, "clone", "-q", origin, pc);
  const restarts: string[] = [];
  const run: Runner = async (bin, args, o) => {
    if (bin === GIT) return runner(bin, args, o);
    assert.equal(bin, SYSTEMCTL, "senza package-lock cambiato npm non serve");
    if (args.includes("restart")) restarts.push(args.at(-1)!);
    return "";
  };
  const up = new Updater({ root: pc, marker: join(base, "m.json"), run, service: linuxService, unit: () => "salotto.service", restartDelayMs: 0, restartTimeoutMs: 5 });
  const wait = async () => { const k = setInterval(() => {}, 5); try { await up.done; } finally { clearInterval(k); } return up.state(); };

  commit("a.txt", "uno", "Titolo con «accenti» e $(comando)");
  g(src, "push", "-q", origin, "v1-2");
  up.check();
  const s = await wait();
  assert.equal(s.phase, "ready", s.error);
  assert.deepEqual(s.commits, ["Titolo con «accenti» e $(comando)"]);
  // Un commit arrivato dopo la ricerca non si installa: vale quello confermato.
  commit("b.txt", "due", "Arrivato dopo");
  g(src, "push", "-q", origin, "v1-2");
  up.start(s.target);
  await wait();
  assert.equal(g(pc, "rev-parse", "HEAD"), s.target);
  assert.equal(g(pc, "symbolic-ref", "--short", "HEAD"), "v1-2");
  assert.deepEqual(restarts, ["salotto.service"]);

  // Un file non tracciato con lo stesso nome: git rifiuta e nulla cambia.
  writeFileSync(join(pc, "b.txt"), "mio");
  up.check();
  up.start((await wait()).target);
  const bad = await wait();
  assert.equal(bad.phase, "failed");
  assert.match(bad.error, /Nulla è cambiato/);
  assert.match(bad.steps.find((x) => x.id === "applica")!.detail, /b\.txt/, "l'errore dice quale file");
  assert.equal(g(pc, "rev-parse", "HEAD"), s.target);
  assert.equal(readFileSync(join(pc, "b.txt"), "utf8"), "mio");

  writeFileSync(join(pc, "a.txt"), "modificato a mano");
  up.check();
  assert.match((await wait()).error, /modifiche locali/);
  assert.equal(restarts.length, 1);
});

test("rotte: solo Questo PC (mai un telefono), conferma obbligatoria, esito sulla TV al ritorno", async () => {
  const { buildServer } = await import("../src/server.js");
  const { SiteStore } = await import("../src/sites.js");
  const { SettingsStore } = await import("../src/settings.js");
  const { DeviceStore, PairingSessions } = await import("../src/devices.js");
  const { TldStore } = await import("../src/tlds.js");
  const base = join(tmp, "rotte");
  const port = await new Promise<number>((res) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
  const store = new SiteStore(join(base, "sites.json"));
  await store.load();
  const settings = new SettingsStore(join(base, "settings.json"));
  await settings.load();
  const devices = new DeviceStore(join(base, "devices.json"), join(base, "local.token"));
  await devices.load();
  const f = fake();
  mkdirSync(join(f.root, "dati"));
  writeFileSync(f.marker, JSON.stringify({ target: A, count: 1 }));
  await f.up.load();
  const r = await buildServer({ store, settings, devices, pairings: new PairingSessions(), tlds: new TldStore(join(base, "t.txt"), async () => "COM\n"), port, quit: async () => {}, lan: () => null, updater: f.up });
  try {
    const call = async (method: string, path: string, auth: string | null, json?: unknown) => {
      const x = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(json ? { "Content-Type": "application/json" } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) });
      return { status: x.status, body: (await x.json()) as any };
    };
    const { token: phone } = await devices.addPhone("Telefono");
    const pc = devices.pcTokenValue();
    for (const [m, p] of [["GET", "/api/update"], ["POST", "/api/update/check"], ["POST", "/api/update"]] as const) {
      assert.equal((await call(m, p, null)).status, 401);
      assert.equal((await call(m, p, phone, m === "POST" ? { confirm: true, target: B } : undefined)).status, 403, `${m} ${p} da un telefono`);
    }
    assert.equal(f.calls.filter((c) => c.includes("fetch")).length, 0);
    const notice = await new Promise<any>((res, rej) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.on("open", () => ws.send(JSON.stringify({ type: "auth", token: pc })));
      ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.type === "notice") { ws.close(); res(m); } });
      ws.on("error", rej);
    });
    assert.match(notice.message, /aggiornato/);
    assert.equal((await call("POST", "/api/update/check", pc, {})).status, 202);
    await f.up.done;
    const s = (await call("GET", "/api/update", pc)).body;
    assert.equal(s.phase, "ready");
    assert.equal((await call("POST", "/api/update", pc, { target: s.target })).status, 400, "senza conferma");
    assert.equal((await call("POST", "/api/update", pc, { confirm: true, target: A })).status, 409, "commit diverso da quello mostrato");
    assert.ok(!f.calls.some((c) => c.includes(" pull ")));
    assert.equal((await call("POST", "/api/update", pc, { confirm: true, target: s.target })).status, 202);
    const k = setInterval(() => {}, 5);
    await f.up.done;
    clearInterval(k);
    assert.ok(f.calls.some((c) => c.includes(" pull ")));
  } finally {
    await r.close();
  }
});

test("aggiorna su macOS (simulato): controllo e riavvio del LaunchAgent con launchctl", async () => {
  const f = fake({ service: darwinService({ SALOTTO_SERVICE: "it.salotto.server" }, () => 501), unit: "it.salotto.server" });
  await f.check();
  await f.apply();
  assert.ok(f.calls.includes("/bin/launchctl print gui/501/it.salotto.server"), "il servizio deve esistere");
  assert.ok(f.calls.includes("/bin/launchctl kickstart -k gui/501/it.salotto.server"));
  assert.deepEqual(JSON.parse(f.markerAtRestart()), { target: B, count: 2 });
  assert.ok(!f.calls.some((c) => c.startsWith(SYSTEMCTL)));
});

test("aggiorna su Windows (simulato): niente systemctl, si esce con il codice che il supervisore riconosce", async () => {
  const codes: number[] = [];
  let markerAtExit = "";
  const f = fake({ service: win32Service({ SALOTTO_SERVICE: "Salotto" }), unit: "Salotto", exit: (c) => { codes.push(c); markerAtExit = readFileSync(f.marker, "utf8"); } });
  await f.check();
  await f.apply();
  assert.deepEqual(codes, [RESTART_EXIT]);
  assert.deepEqual(JSON.parse(markerAtExit), { target: B, count: 2 }, "l'esito è scritto prima dell'uscita");
  assert.ok(f.calls.some((c) => c.startsWith("schtasks.exe /Query /TN Salotto")), "l'attività deve esistere");
  assert.ok(!f.calls.some((c) => c.startsWith(SYSTEMCTL)));
});

test("servizio: chi è avviato a mano non si aggiorna; i nomi si riconoscono per sistema", () => {
  assert.equal(darwinService({}).current(), null);
  assert.equal(darwinService({ XPC_SERVICE_NAME: "it.salotto.server" }).current(), "it.salotto.server");
  assert.equal(darwinService({ XPC_SERVICE_NAME: "com.apple.Terminal" }).current(), null);
  assert.equal(darwinService({ SALOTTO_SERVICE: "it.salotto.server; rm -rf" }).current(), null, "solo nomi validi");
  assert.equal(win32Service({}).current(), null);
  assert.equal(win32Service({ SALOTTO_SERVICE: "Salotto" }).current(), "Salotto");
  assert.deepEqual(linuxService.restart("salotto.service"), { bin: SYSTEMCTL, args: ["--user", "restart", "--no-block", "salotto.service"] });
});
