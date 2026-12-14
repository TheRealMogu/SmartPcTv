import { test } from "node:test";
import { onlyCopy } from "./helpers.js";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SiteStore, domainOf, monogramOf } from "../src/sites.js";

test("monogramOf", () => {
  assert.equal(monogramOf("Disney+"), "D+");
  assert.equal(monogramOf("Netflix"), "N");
  assert.equal(monogramOf("Prime Video"), "PV");
  assert.equal(monogramOf("  "), "?");
});

test("domainOf toglie www", () => {
  assert.equal(domainOf("https://www.netflix.com/it"), "netflix.com");
  assert.equal(domainOf("non un url"), "non un url");
});

test("store: crea i siti di prova, scrive atomico, rilegge", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-"));
  const file = join(dir, "sites.json");
  const a = new SiteStore(file);
  await a.load();
  assert.equal(a.list().length, 9);
  assert.deepEqual(await readdir(dir), ["sites.json"], "nessun file temporaneo rimasto");
  const b = new SiteStore(file);
  await b.load();
  assert.deepEqual(b.list(), a.list());
  assert.equal(JSON.parse(await readFile(file, "utf8"))[0].name, "Disney+");
});

test("store: un file con formato errato non ferma l'avvio: copia .rovinato e siti iniziali", async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-"));
  const file = join(dir, "sites.json");
  const fs = await import("node:fs/promises");
  await fs.writeFile(file, '{"a":1}');
  const orig = console.error;
  console.error = () => {};
  try {
    const s = new SiteStore(file);
    await s.load();
    assert.ok(s.list().length > 0);
  } finally {
    console.error = orig;
  }
  assert.equal(await onlyCopy(file), '{"a":1}');
});
