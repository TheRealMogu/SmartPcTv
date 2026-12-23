// Regressione Linux dopo il livello src/platform: comandi, percorsi e nomi come prima della refactor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { linux, linuxAudio, linuxPower, linuxVolume } from "../src/platform/linux.js";
import { lockFilePath } from "../src/instance.js";
import { Pointer } from "../src/input.js";
import type { Run } from "../src/platform/types.js";
import { onlyOn } from "./helpers.js";

const recorder = (answers: Record<string, string> = {}) => {
  const calls: string[] = [];
  const run: Run = async (file, args) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    return { stdout: answers[key] ?? "" };
  };
  return { run, calls };
};

test("Linux: volume — wpctl con gli stessi argomenti di prima", async () => {
  const r = recorder({ "wpctl get-volume @DEFAULT_AUDIO_SINK@": "Volume: 0.50\n" });
  const v = linuxVolume(r.run);
  await v.get();
  await v.step(5);
  await v.step(-10);
  assert.deepEqual(r.calls, [
    "wpctl get-volume @DEFAULT_AUDIO_SINK@",
    "wpctl set-mute @DEFAULT_AUDIO_SINK@ 0",
    "wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 5%+",
    "wpctl get-volume @DEFAULT_AUDIO_SINK@",
    "wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 10%-", // scendendo non si toglie il muto
    "wpctl get-volume @DEFAULT_AUDIO_SINK@",
  ]);
});

test("Linux: uscite audio — wpctl status e set-default", async () => {
  const r = recorder({ "wpctl status": " ├─ Sinks:\n │  *   52. Uscita B [vol: 0.50]\n │\n ├─ Sources:\n" });
  const a = linuxAudio(r.run);
  assert.deepEqual(await a.list(), [{ id: 52, name: "Uscita B", default: true }]);
  assert.equal(await a.setDefault(52), true);
  assert.deepEqual(r.calls, ["wpctl status", "wpctl status", "wpctl set-default 52"]);
});

test("Linux: spegni e sospendi — busctl per la lettura, systemctl da utente della sessione (niente sudo)", async () => {
  const r = recorder({ "busctl --system call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager CanSuspend": 's "yes"\n' });
  const sys: Array<[string, string[]]> = [];
  const p = linuxPower(r.run, ((file: string, args: string[]) => void sys.push([file, args])) as any);
  assert.equal(await p.can("suspend"), "yes");
  assert.equal(await p.can("poweroff"), "na", "risposta vuota = non disponibile");
  assert.deepEqual(r.calls.at(-1), "busctl --system call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager CanPowerOff");
  p.run("suspend");
  p.run("poweroff");
  assert.deepEqual(sys, [["systemctl", ["suspend"]], ["systemctl", ["poweroff"]]]);
  assert.ok(sys.every(([f]) => f !== "sudo"));
});

test("Linux: cartella dati, nome di Chrome e piattaforma", () => {
  assert.equal(linux.id, "linux");
  assert.equal(linux.dataDir(), join(homedir(), ".config", "salotto"));
  assert.equal(linux.chromeBin(), "google-chrome-stable");
});

test("Linux: percorsi di config senza variabili d'ambiente (cartella dati, profilo dedicato, Chrome)", { skip: onlyOn(["linux"], "percorsi di Linux; macOS usa ~/Library/Application Support") }, () => {
  const code = `import("./src/config.ts").then((c) => console.log(JSON.stringify([c.CONFIG_DIR, c.CHROME_PROFILE_DIR, c.CHROME_BIN, c.SITES_FILE])))`;
  const env = { ...process.env };
  delete env.SALOTTO_DIR;
  delete env.SALOTTO_CHROME;
  const r = spawnSync(process.execPath, ["--import", "tsx", "-e", code], { env, encoding: "utf8", cwd: process.cwd() });
  const [dir, profile, bin, sites] = JSON.parse(r.stdout.trim().split("\n").at(-1)!);
  assert.equal(dir, join(homedir(), ".config", "salotto"));
  assert.equal(profile, join(homedir(), ".config", "salotto", "chrome-profile"));
  assert.notEqual(profile, join(homedir(), ".config", "google-chrome"));
  assert.equal(bin, "google-chrome-stable");
  assert.equal(sites, join(homedir(), ".config", "salotto", "sites.json"));
});

test("Linux: file di blocco — XDG_RUNTIME_DIR, altrimenti /tmp, mai TMPDIR", { skip: onlyOn(["linux", "darwin"], "percorsi POSIX") }, () => {
  assert.equal(lockFilePath({ XDG_RUNTIME_DIR: "/run/user/1000" }, "linux", "/altro"), "/run/user/1000/salotto.lock");
  assert.equal(lockFilePath({}, "linux", "/altro"), "/tmp/salotto.lock");
  assert.equal(lockFilePath({ TMPDIR: "/var/tmp/sessione" }, "linux", "/var/tmp/sessione"), "/tmp/salotto.lock", "TMPDIR non sposta il lock");
  // Fuori da Linux la cartella temporanea del sistema è quella giusta.
  assert.equal(lockFilePath({}, "darwin", "/var/folders/x"), join("/var/folders/x", "salotto.lock"));
});

test("Linux: il mouse parla al ponte con gli stessi codici di prima", () => {
  const sent: string[] = [];
  const p = new Pointer() as any;
  p.send = (l: string) => void sent.push(l);
  p.move(15, -3);
  p.down("left");
  p.up("right");
  p.scroll(0, 2);
  p.scroll(1, 0);
  assert.deepEqual(sent, [
    "2 0 15 2 1 -3 0 0 0",
    "1 272 1 0 0 0",
    "1 273 0 0 0 0",
    "2 8 -2 0 0 0", // la pagina scorre in basso = rotellina indietro
    "2 6 1 0 0 0",
  ]);
});
