import { PORT, LAUNCH_CHROME, SITES_FILE } from "./config.js";
import { unlinkSync } from "node:fs";
import { LOCK_FILE, acquireLock } from "./instance.js";
import { SiteStore } from "./sites.js";
import { SettingsStore, AuthStore } from "./settings.js";
import { TldStore } from "./tlds.js";
import { lanInfo } from "./network.js";
import { buildServer } from "./server.js";
import { ensureChrome, goBack, goHome, quitChrome, watchChrome } from "./chrome.js";
import { startOverlay } from "./overlay.js";

// Istanza unica: un secondo avvio non apre nulla, porta in primo piano quella che c'è.
const lock = await acquireLock();
if (!lock.ok) {
  console.log(`[salotto] già in esecuzione (pid ${lock.pid}): lo porto in primo piano`);
  await fetch(`http://127.0.0.1:${PORT}/api/focus`, { method: "POST", signal: AbortSignal.timeout(5000) }).catch(() => {});
  process.exit(0);
}
process.on("exit", () => {
  try {
    unlinkSync(LOCK_FILE);
  } catch {
    /* già tolto */
  }
});

const store = new SiteStore();
await store.load();
const settings = new SettingsStore();
await settings.load();
const tlds = new TldStore();
void tlds.init().then(() => console.log(`[tlds] ${tlds.all().length} estensioni`));
const auth = new AuthStore();
await auth.load();
console.log(`[sites] ${store.list().length} siti da ${SITES_FILE}`);

let stopWatch = () => {};
let stopOverlay = () => {};
let closing = false;
let running: Awaited<ReturnType<typeof buildServer>>;

/** Esce da Salotto: ferma server e riavvio automatico, chiude il Chrome dedicato. Il PC resta acceso. */
const quit = async () => {
  if (closing) return;
  closing = true;
  stopWatch();
  stopOverlay();
  if (LAUNCH_CHROME) await quitChrome();
  await running.close();
  process.exit(0);
};

running = await buildServer({ store, settings, auth, tlds, port: PORT, lan: lanInfo, quit });
console.log(`[server] http://127.0.0.1:${PORT}/tv`);

if (LAUNCH_CHROME) {
  await ensureChrome();
  stopWatch = watchChrome();
  // Overlay Home/Indietro nelle pagine dei siti (si ricollega da solo se Chrome si riapre).
  stopOverlay = startOverlay((action) => {
    (action === "home" ? goHome() : goBack()).catch((e: Error) => console.error(`[overlay] ${action}: ${e.message}`));
  });
}

process.on("SIGINT", () => void quit());
process.on("SIGTERM", () => void quit());
