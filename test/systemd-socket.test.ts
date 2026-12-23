// Attivazione tramite socket di systemd: quali socket si accettano, e una prova vera con systemd-socket-activate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { socketRole, systemdFds } from "../src/systemd-socket.js";

test("socket di systemd: solo per questo processo, solo su Linux, solo socket veri; le variabili si tolgono sempre", () => {
  const env = (): NodeJS.ProcessEnv => ({ LISTEN_FDS: "2", LISTEN_PID: "42", LISTEN_FDNAMES: "a:b" });
  const yes = () => true;
  let e = env();
  assert.deepEqual(systemdFds(e, 42, "linux", yes), [3, 4]);
  assert.equal(e.LISTEN_FDS, undefined, "tolte: i figli (Chrome) non le ereditano");
  assert.equal(e.LISTEN_PID, undefined);
  assert.equal(e.LISTEN_FDNAMES, undefined);
  e = env();
  assert.deepEqual(systemdFds(e, 43, "linux", yes), [], "pid diverso: erano per un altro processo");
  assert.equal(e.LISTEN_FDS, undefined);
  assert.deepEqual(systemdFds(env(), 42, "darwin", yes), [], "solo Linux");
  assert.deepEqual(systemdFds(env(), 42, "linux", (fd) => fd === 4), [4], "un fd che non è un socket si ignora");
  assert.deepEqual(systemdFds({}, 42, "linux", yes), []);
  assert.deepEqual(systemdFds({ LISTEN_FDS: "x", LISTEN_PID: "42" }, 42, "linux", yes), []);
});

test("socket di systemd: si tengono il loopback e un indirizzo privato IPv4 sulla porta giusta, mai 0.0.0.0", () => {
  const a = (address: string, port = 3000, family = "IPv4") => ({ address, port, family });
  assert.equal(socketRole(a("127.0.0.1"), 3000), "loopback");
  assert.equal(socketRole(a("10.0.0.1"), 3000), "lan");
  assert.equal(socketRole(a("0.0.0.0"), 3000), null);
  assert.equal(socketRole(a("::", 3000, "IPv6"), 3000), null);
  assert.equal(socketRole(a("8.8.8.8"), 3000), null, "indirizzo pubblico");
  assert.equal(socketRole(a("127.0.0.2"), 3000), null, "altro loopback");
  assert.equal(socketRole(a("169.254.0.1"), 3000), null, "link-local");
  assert.equal(socketRole(a("127.0.0.1", 3001), 3000), null, "porta diversa");
  assert.equal(socketRole("/run/salotto.sock", 3000), null);
  assert.equal(socketRole(null, 3000), null);
});

const hasActivate = (() => {
  if (process.platform !== "linux") return false;
  try {
    execFileSync("systemd-socket-activate", ["--help"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("attivazione vera: il server parte alla prima connessione sul socket e usa quello; 0.0.0.0 e porta sbagliata rifiutati", { skip: hasActivate ? false : "systemd-socket-activate non disponibile (solo Linux con systemd)", timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-socket-"));
  const root = fileURLToPath(new URL("..", import.meta.url));
  const port = 39000 + Math.floor(Math.random() * 500);
  const p = spawn("systemd-socket-activate", [
    "-E", `SALOTTO_DIR=${join(dir, "dati")}`, "-E", `SALOTTO_PORT=${port}`, "-E", "SALOTTO_NO_CHROME=1", "-E", `XDG_RUNTIME_DIR=${dir}`, "-E", "PATH", "-E", "HOME",
    "-l", `127.0.0.1:${port}`, "-l", `0.0.0.0:${port + 1}`, "-l", `127.0.0.1:${port + 2}`,
    process.execPath, "--import", "tsx", "src/main.ts",
  ], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  p.stdout.on("data", (d) => (log += d));
  p.stderr.on("data", (d) => (log += d));
  try {
    for (let i = 0; i < 50 && !log.includes(`Listening on 127.0.0.1:${port + 2}`); i++) await new Promise((r) => setTimeout(r, 100));
    // Salotto è fermo: la prima richiesta lo fa partire e aspetta la risposta.
    const r = await fetch(`http://127.0.0.1:${port}/tv`, { signal: AbortSignal.timeout(40_000) });
    assert.equal(r.status, 200);
    assert.match(log, /avviato da systemd: uso i suoi socket/);
    assert.match(log, new RegExp(`rifiutato \\(0\\.0\\.0\\.0:${port + 1}\\)`));
    assert.match(log, new RegExp(`rifiutato \\(127\\.0\\.0\\.1:${port + 2}\\)`));
    await assert.rejects(fetch(`http://127.0.0.1:${port + 1}/tv`, { signal: AbortSignal.timeout(1_500) }), "0.0.0.0: nessuno risponde");
  } finally {
    p.kill("SIGTERM"); // systemd-socket-activate si sostituisce con Node (stesso pid)
    await new Promise((r) => (p.exitCode !== null ? r(null) : p.once("exit", r)));
    await rm(dir, { recursive: true, force: true });
  }
});
