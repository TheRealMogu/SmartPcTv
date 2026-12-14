import { test } from "node:test";
import assert from "node:assert/strict";
import { SleepTimer, parseMinutes, type TimerDeps } from "../src/sleeptimer.js";
import { parseSinks } from "../src/audio.js";

function fake() {
  let t = 1_000_000;
  const jobs: Array<{ at: number; fn: () => void; id: number }> = [];
  let n = 0;
  const deps: TimerDeps = {
    now: () => t,
    setTimeout: (fn, ms) => (jobs.push({ at: t + ms, fn, id: ++n }), n),
    clearTimeout: (id) => {
      const i = jobs.findIndex((j) => j.id === id);
      if (i >= 0) jobs.splice(i, 1);
    },
  };
  const advance = (ms: number) => {
    t += ms;
    for (const j of jobs.filter((x) => x.at <= t)) {
      jobs.splice(jobs.indexOf(j), 1);
      j.fn();
    }
  };
  return { deps, advance, pending: () => jobs.length };
}

test("timer: allo scadere sospende una volta sola e si spegne", () => {
  const f = fake();
  let fired = 0, changes = 0;
  const tm = new SleepTimer(() => fired++, () => changes++, f.deps);
  tm.set(30);
  assert.deepEqual(tm.view(), { minutes: 30, endsAt: 1_000_000 + 30 * 60_000 });
  f.advance(29 * 60_000);
  assert.equal(fired, 0);
  f.advance(60_000);
  assert.equal(fired, 1);
  assert.equal(tm.view(), null);
  assert.ok(changes >= 2);
});

test("timer: cambiare o spegnere riparte da zero e annulla il precedente", () => {
  const f = fake();
  let fired = 0;
  const tm = new SleepTimer(() => fired++, () => {}, f.deps);
  tm.set(30);
  f.advance(20 * 60_000);
  tm.set(60);
  assert.equal(f.pending(), 1);
  f.advance(40 * 60_000);
  assert.equal(fired, 0);
  tm.set(0);
  assert.equal(f.pending(), 0);
  assert.equal(tm.view(), null);
  f.advance(2 * 3600_000);
  assert.equal(fired, 0);
});

test("timer: accetta solo 0, 30, 60, 90", () => {
  assert.equal(parseMinutes(60), 60);
  assert.equal(parseMinutes(0), 0);
  for (const v of [45, -30, "30", null, 90.5, NaN]) assert.equal(parseMinutes(v), null);
});

test("audio: elenco delle uscite da wpctl status", () => {
  const status = `PipeWire 'pipewire-0' [1.4.2, utente@pc, cookie:1]
 └─ Clients:
        33. WirePlumber                         [1.4.2, utente@pc]

Audio
 ├─ Devices:
 │      44. Scheda audio integrata              [alsa]
 │
 ├─ Sinks:
 │      51. Scheda audio integrata Digital Stereo (HDMI) [vol: 0.40]
 │  *   52. Scheda audio integrata Analog Stereo [vol: 0.50]
 │
 ├─ Sources:
 │      53. Scheda audio integrata Stereo        [vol: 1.00]
 │
 └─ Streams:

Video
 └─ Devices:
`;
  assert.deepEqual(parseSinks(status), [
    { id: 51, name: "Scheda audio integrata Digital Stereo (HDMI)", default: false },
    { id: 52, name: "Scheda audio integrata Analog Stereo", default: true },
  ]);
  assert.deepEqual(parseSinks("niente"), []);
});
