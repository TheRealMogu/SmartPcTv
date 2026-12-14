// Prova a mano su un Chrome VERO (da lanciare sul mini PC): avvio, identità, scheda gestita, chiusura.
//   npx tsx scripts/verifica-chrome.ts
// Usa una cartella dati temporanea (mai il profilo di tutti i giorni) e una porta di debug scelta dal sistema
// (Chrome parte con --remote-debugging-port=0 e la scrive in DevToolsActivePort). Serve un display (Chrome si apre a tutto
// schermo); senza display o come root si può indicare in SALOTTO_CHROME uno script che aggiunge --headless=new e --no-sandbox.
import { createServer } from "node:http";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "salotto-verifica-"));
process.env.SALOTTO_DIR = dir;
process.env.SALOTTO_PORT ??= "3999";
const c = await import("../src/chrome.js");
const cfg = await import("../src/config.js");
const dt = await import("../src/devtools.js");

let ko = 0;
const report = (nome: string, ok: boolean, dettaglio = "") => {
  if (!ok) ko++;
  console.log(`${ok ? "OK" : "KO"}  ${nome}${dettaglio ? ` — ${dettaglio}` : ""}`);
};

// Una pagina /tv minima, così la scheda sta davvero sull'indirizzo della home.
const tv = createServer((_, res) => res.setHeader("content-type", "text/html").end("<title>Salotto prova</title><p>prova</p>"));
await new Promise<void>((r) => tv.listen(cfg.PORT, "127.0.0.1", () => r()));

try {
  // 1. Avvio
  const started = await c.ensureChrome();
  report("avvio", started, started ? `porta ${dt.debugState.port}` : (c.lastChromeError ?? "Chrome non partito"));

  if (started) {
    // 2. Verifica d'identità (DevToolsActivePort nel profilo dedicato)
    try {
      const url = await c.verifyBrowser();
      const file = await readFile(join(cfg.CHROME_PROFILE_DIR, "DevToolsActivePort"), "utf8");
      report("verifica identità", true, `${url} (DevToolsActivePort: ${file.split("\n")[0]})`);
    } catch (e) {
      report("verifica identità", false, (e as Error).message);
    }

    // 3. Scheda gestita: comanda solo la scheda sulla home di Salotto
    try {
      const tabs = (await (await fetch(`${dt.debugBase()}/json/list`)).json()) as Array<{ type: string; url: string }>;
      const homes = tabs.filter((t) => t.type === "page" && c.isHomeUrl(t.url));
      const r = (await c.cdp("Runtime.evaluate", { expression: "location.href", returnByValue: true })) as { result?: { value?: string } };
      const href = r.result?.value ?? "";
      report("scheda gestita", homes.length === 1 && c.isHomeUrl(href), `schede sulla home: ${homes.length}, comandata: ${href || "?"}`);
    } catch (e) {
      report("scheda gestita", false, (e as Error).message);
    }

    // 4. Chiusura ordinata
    const sent = await c.quitChrome();
    let gone = false;
    for (let i = 0; i < 40 && !gone; i++) {
      await new Promise((r) => setTimeout(r, 250));
      gone = !(await c.chromeAlive());
    }
    report("chiusura", sent && gone, sent ? (gone ? "Chrome chiuso" : "Chrome ancora attivo dopo 10 s") : "Browser.close non inviato");
  }
} finally {
  tv.close();
  await rm(dir, { recursive: true, force: true });
}
console.log(ko === 0 ? "\nRISULTATO: OK" : `\nRISULTATO: KO (${ko} controlli falliti)`);
process.exit(ko === 0 ? 0 : 1);
