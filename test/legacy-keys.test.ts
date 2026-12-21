import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../src/devices.js";
import { SettingsStore } from "../src/settings.js";
import { copies } from "./helpers.js";

// Chiavi di funzioni tolte (accensione dalla rete): si ignorano, senza errori e senza perdere il resto.
const OLD = { wol: { enabled: true, port: 9 }, mac: "00:00:00:00:00:00", broadcast: null };

test("settings.json con chiavi di funzioni tolte: si carica, il resto resta, al salvataggio spariscono", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-legacy-"));
  try {
    const f = join(dir, "settings.json");
    await writeFile(f, JSON.stringify({ sensitivity: 8, ...OLD }));
    const s = new SettingsStore(f);
    await s.load();
    assert.equal(s.get().sensitivity, 8);
    assert.equal(s.unsaved, false);
    await s.update({ sensitivity: 7 });
    const saved = JSON.parse(await readFile(f, "utf8"));
    assert.equal(saved.sensitivity, 7);
    for (const k of Object.keys(OLD)) assert.equal(k in saved, false, k);
    assert.equal((await copies(f)).length, 0, "il file non è considerato rovinato");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("devices.json con chiavi di funzioni tolte: i telefoni restano abbinati", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-legacy-"));
  try {
    const f = join(dir, "devices.json");
    const open = async () => { const s = new DeviceStore(f, join(dir, "local.token")); await s.load(); return s; };
    const { device } = await (await open()).addPhone("Uno");
    const raw = JSON.parse(await readFile(f, "utf8"));
    await writeFile(f, JSON.stringify({ ...raw, ...OLD, devices: raw.devices.map((d: object) => ({ ...d, ...OLD })) }));
    const again = await open();
    assert.deepEqual(again.phones().map((d) => d.id), [device.id]);
    assert.equal((await copies(f)).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
