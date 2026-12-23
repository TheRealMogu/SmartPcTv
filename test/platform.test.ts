import { test } from "node:test";
import assert from "node:assert/strict";
import { linuxAudio, linuxVolume } from "../src/platform/linux.js";
import { usePlatform, platform } from "../src/platform/index.js";
import type { Run } from "../src/platform/types.js";
import { onlyOn } from "./helpers.js";

const recorder = (answers: Record<string, string>) => {
  const calls: string[] = [];
  const run: Run = async (file, args) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    return { stdout: answers[key] ?? "" };
  };
  return { run, calls };
};

test("linux: volume legge e cambia a passi, toglie il muto salendo", async () => {
  const r = recorder({ "wpctl get-volume @DEFAULT_AUDIO_SINK@": "Volume: 0.45\n" });
  const v = linuxVolume(r.run);
  assert.deepEqual(await v.step(5), { percent: 45, muted: false });
  assert.deepEqual(r.calls.slice(0, 2), ["wpctl set-mute @DEFAULT_AUDIO_SINK@ 0", "wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 5%+"]);
  const r2 = recorder({ "wpctl get-volume @DEFAULT_AUDIO_SINK@": "Volume: 0.30 [MUTED]\n" });
  assert.deepEqual(await linuxVolume(r2.run).step(-100), { percent: 30, muted: true });
  assert.ok(r2.calls.includes("wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 25%-"));
});

test("linux: l'uscita audio si sceglie solo tra quelle elencate", async () => {
  const status = " ├─ Sinks:\n │      51. Uscita A [vol: 0.40]\n │  *   52. Uscita B [vol: 0.50]\n │\n ├─ Sources:\n";
  const r = recorder({ "wpctl status": status });
  const a = linuxAudio(r.run);
  assert.equal(await a.setDefault(999), false);
  assert.equal(await a.setDefault(51), true);
  assert.ok(r.calls.includes("wpctl set-default 51"));
  assert.ok(!r.calls.includes("wpctl set-default 999"));
});

test("platform(): su un sistema senza uscite audio la voce risulta assente", () => {
  const base = platform();
  usePlatform({ ...base, audio: null });
  assert.equal(platform().audio, null);
  usePlatform(null);
});

import { parseVolumeSettings, chromePath as macChrome, darwinVolume, darwinPower } from "../src/platform/darwin.js";
import { parseVolume, chromePath as winChrome, win32Volume } from "../src/platform/win32.js";
import { ScriptPointer } from "../src/platform/script-pointer.js";
import { EventEmitter } from "node:events";

test("macOS: lettura del volume, passi e Chrome", { skip: onlyOn(["linux", "darwin"], "percorsi POSIX") }, async () => {
  assert.deepEqual(parseVolumeSettings("output volume:50, input volume:75, alert volume:100, output muted:false"), { percent: 50, muted: false });
  assert.deepEqual(parseVolumeSettings("output volume:0, input volume:75, alert volume:100, output muted:true"), { percent: 0, muted: true });
  assert.throws(() => parseVolumeSettings("boh"));
  const r = recorder({ "osascript -e get volume settings": "output volume:96, input volume:1, alert volume:1, output muted:false" });
  await darwinVolume(r.run).step(10);
  assert.ok(r.calls.includes("osascript -e set volume output volume 100"));
  assert.equal(macChrome(() => false, "/home/x"), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  assert.equal(macChrome((p) => p.startsWith("/home/x/"), "/home/x"), "/home/x/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
});

test("macOS: sospendi e spegni usano pmset e System Events", () => {
  const r = recorder({});
  darwinPower(r.run).run("suspend");
  darwinPower(r.run).run("poweroff");
  assert.deepEqual(r.calls, ["pmset sleepnow", 'osascript -e tell application "System Events" to shut down']);
});

test("Windows: lettura del volume e ricerca di Chrome", async () => {
  assert.deepEqual(parseVolume("45 0\r\n"), { percent: 45, muted: false });
  assert.deepEqual(parseVolume("0 1"), { percent: 0, muted: true });
  assert.throws(() => parseVolume("errore"));
  const asked: string[] = [];
  const vol = win32Volume(async (line) => (asked.push(line), line === "v set 35" ? "35 0" : "30 0"));
  assert.deepEqual(await vol.step(5), { percent: 35, muted: false });
  assert.deepEqual(asked, ["v get", "v set 35"], "una richiesta al ponte già aperto, nessun processo nuovo");
  assert.equal(winChrome({ ProgramFiles: "C:\\P", LOCALAPPDATA: "C:\\L" }, () => false), "chrome.exe");
  assert.match(winChrome({ ProgramFiles: "C:\\P", LOCALAPPDATA: "C:\\L" }, (p) => p.startsWith("C:\\L")), /^C:\\L/);
});

test("mouse a script: protocollo a righe, scroll frazionario accumulato, limiti", async () => {
  const lines: string[] = [];
  const stdin: any = Object.assign(new EventEmitter(), { writable: true, write: (s: string) => (lines.push(s.trim()), true), end() {} });
  const proc: any = Object.assign(new EventEmitter(), { stdin, stderr: new EventEmitter(), exitCode: null, killed: false });
  const p = new ScriptPointer("x", [], () => proc);
  p.move(5.4, -3);
  p.move(0, 0);
  p.move(5000, -5000);
  p.down("right");
  p.up("right");
  p.scroll(0, 0.6);
  p.scroll(0, 0.6);
  p.scroll(-2, -1);
  await p.click();
  assert.deepEqual(lines, ["m 5 -3", "m 1000 -1000", "d R", "u R", "w 0 1", "w -2 0", "d L", "u L"]);
});
