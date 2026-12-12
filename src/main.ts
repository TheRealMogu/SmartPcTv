import { HOST, PORT, LAUNCH_CHROME, SITES_FILE } from "./config.js";
import { SiteStore } from "./sites.js";
import { buildServer } from "./server.js";
import { ensureChrome, goBack, goHome, watchChrome } from "./chrome.js";
import { startOverlay } from "./overlay.js";

const store = new SiteStore();
await store.load();
console.log(`[sites] ${store.list().length} siti da ${SITES_FILE}`);

const { close } = await buildServer(store);
console.log(`[server] http://${HOST}:${PORT}/tv`);

let stopWatch = () => {};
let stopOverlay = () => {};
if (LAUNCH_CHROME) {
  await ensureChrome();
  stopWatch = watchChrome();
  // Overlay Home/Indietro nelle pagine dei siti (si ricollega da solo se Chrome si riapre).
  stopOverlay = startOverlay((action) => {
    (action === "home" ? goHome() : goBack()).catch((e: Error) => console.error(`[overlay] ${action}: ${e.message}`));
  });
}

const shutdown = async () => {
  stopWatch();
  stopOverlay();
  await close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
