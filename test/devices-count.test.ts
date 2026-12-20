import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../src/devices.js";

async function fresh() {
  const dir = await mkdtemp(join(tmpdir(), "salotto-count-"));
  const s = new DeviceStore(join(dir, "devices.json"), join(dir, "local.token"));
  await s.load();
  return { s, done: () => rm(dir, { recursive: true, force: true }) };
}

test("conteggio telefoni: Questo PC non conta, i telefoni sì; il QR segue i telefoni COLLEGATI, non quelli abbinati", async () => {
  const { s, done } = await fresh();
  try {
    assert.equal(s.list().filter((d) => d.kind === "pc").length, 1);
    assert.equal(s.phones().length, 0);
    assert.equal(s.qrPrompt(0), true, "solo il PC: il QR compare");
    const a = await s.addPhone("Uno");
    const b = await s.addPhone("Due");
    assert.equal(s.phones().length, 2);
    assert.equal(s.list().length, 3, "PC più due telefoni");
    assert.equal(s.qrPrompt(0), true, "abbinati ma nessuno collegato: il QR compare");
    assert.equal(s.qrPrompt(1), false, "un telefono collegato: niente QR");
    await s.remove(a.device.id);
    assert.equal(s.phones().length, 1);
    assert.equal(s.qrPrompt(1), false);
    await s.remove(b.device.id);
    assert.equal(s.phones().length, 0);
    assert.equal(s.qrPrompt(0), true, "tolti tutti i telefoni, il PC resta ma il QR ricompare");
  } finally {
    await done();
  }
});

test("conteggio telefoni: dopo un riavvio la chiusura del QR non resta", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-count-"));
  try {
    const f = join(dir, "devices.json"), t = join(dir, "local.token");
    const s1 = new DeviceStore(f, t);
    await s1.load();
    await s1.dismissQr();
    assert.equal(s1.qrPrompt(0), false);
    const s2 = new DeviceStore(f, t);
    await s2.load();
    assert.equal(s2.qrPrompt(0), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
