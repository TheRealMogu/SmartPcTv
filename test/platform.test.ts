import { test } from "node:test";
import assert from "node:assert/strict";
import { linuxAudio, linuxVolume } from "../src/platform/linux.js";
import { usePlatform, platform } from "../src/platform/index.js";
import type { Run } from "../src/platform/types.js";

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
