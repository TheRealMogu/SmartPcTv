import { HOST, PORT, LAUNCH_CHROME, SITES_FILE } from "./config.js";
import { SiteStore } from "./sites.js";
import { buildServer } from "./server.js";
import { ensureChrome, watchChrome } from "./chrome.js";

const store = new SiteStore();
await store.load();
console.log(`[sites] ${store.list().length} siti da ${SITES_FILE}`);

const { close } = await buildServer(store);
console.log(`[server] http://${HOST}:${PORT}/tv`);

let stopWatch = () => {};
if (LAUNCH_CHROME) {
  await ensureChrome();
  stopWatch = watchChrome();
}

const shutdown = async () => {
  stopWatch();
  await close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
