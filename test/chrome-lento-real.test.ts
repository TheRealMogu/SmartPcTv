// Chrome VERO con avvio lento simulato: il lanciatore aspetta 7 s prima di avviarlo (PC appena acceso, disco
// lento). Prima Salotto dava errore dopo circa 5 s; ora aspetta con controlli ripetuti fino a 45 s.
// File a parte: la configurazione (SALOTTO_CHROME) si legge una volta per processo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "./helpers.js";

const bin = findChrome();
const DELAY_S = 7;

test(`Chrome reale lento (parte dopo ${DELAY_S} s): nessun errore, nessun secondo Chrome`, { skip: !bin ? "nessun Chrome/Chromium trovato" : process.platform === "win32" ? "il lanciatore lento è uno script sh" : false, timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "salotto-lento-"));
  const wrapper = join(dir, "chrome.sh");
  const count = join(dir, "avvii");
  writeFileSync(wrapper, `#!/bin/sh\necho x >> "${count}"\nsleep ${DELAY_S}\nexec "${bin}" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage "$@"\n`);
  chmodSync(wrapper, 0o755);
  process.env.SALOTTO_DIR = join(dir, "dati");
  process.env.SALOTTO_CHROME = wrapper;
  process.env.SALOTTO_PORT = "3989"; // porta solo sua: le prove girano in parallelo (3996 e 3998 sono di altre prove)
  const tv = createServer((_, res) => res.setHeader("content-type", "text/html").end("<title>prova</title>"));
  await new Promise<void>((r) => tv.listen(3989, "127.0.0.1", () => r()));
  const c = await import("../src/chrome.js");
  try {
    const t0 = Date.now();
    assert.equal(await c.ensureChrome(), true, c.lastChromeError ?? "");
    const took = Date.now() - t0;
    assert.ok(took >= DELAY_S * 1000, `ha aspettato l'avvio (${took} ms)`);
    assert.equal(c.lastChromeError, null);
    assert.equal(execFileSync("wc", ["-l", count], { encoding: "utf8" }).trim().split(" ")[0], "1", "un solo avvio");
    assert.equal(await c.quitChrome(), true);
  } finally {
    tv.close();
    try { execFileSync("pkill", ["-f", join(dir, "dati")]); } catch { /* già chiuso */ }
    await new Promise((r) => setTimeout(r, 500));
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
