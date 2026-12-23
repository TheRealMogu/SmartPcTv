import { CONFIG_DIR, PORT, LAUNCH_CHROME, SITES_FILE } from "./config.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireLock } from "./instance.js";
import { SiteStore } from "./sites.js";
import { migrateSiteZooms, SettingsStore } from "./settings.js";
import { zoomKey } from "./zoomlevels.js";
import { DeviceStore, PairingSessions, takeLegacyAuth } from "./devices.js";
import { TldStore } from "./tlds.js";
import { lanInfo } from "./network.js";
import { buildServer } from "./server.js";
import { systemdFds } from "./systemd-socket.js";
import { goBack, goHome, isManagedTab, quitChrome, watchChrome } from "./chrome.js";
import { Updater } from "./update.js";
import { startOverlay } from "./overlay.js";

// Socket passati da systemd (attivazione dal telefono, solo Linux): si leggono subito, prima di avviare altri processi.
const listenFds = systemdFds();

// Istanza unica: un secondo avvio non apre nulla, porta in primo piano quella che c'è.
const lock = await acquireLock();
if (!lock.ok) {
  console.log(`[salotto] già in esecuzione (pid ${lock.pid}): lo porto in primo piano`);
  // Anche dal PC serve il token ("Questo PC", in local.token, permessi 0600).
  let token = "";
  try {
    token = readFileSync(join(CONFIG_DIR, "local.token"), "utf8").trim();
  } catch {
    /* mai avviato: niente da portare in primo piano */
  }
  await fetch(`http://127.0.0.1:${PORT}/api/focus`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  process.exit(0);
}
process.on("exit", () => lock.releaseSync()); // toglie il lock solo se è ancora nostro

const store = new SiteStore();
await store.load();
const settings = new SettingsStore();
await settings.load();
await migrateSiteZooms(store, settings, zoomKey);
const tlds = new TldStore();
void tlds.init().then(() => console.log(`[tlds] ${tlds.all().length} estensioni`));
// Versione precedente: un solo codice per tutti. Se un telefono era già collegato diventa un dispositivo abbinato.
const legacyCode = await takeLegacyAuth();
const devices = new DeviceStore();
await devices.load({ code: legacyCode, wasPaired: settings.legacyPaired() });
const pairings = new PairingSessions();
const updater = new Updater();
await updater.load();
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

running = await buildServer({ store, settings, devices, pairings, tlds, updater, port: PORT, lan: lanInfo, quit, listenFds });
console.log(`[server] http://127.0.0.1:${PORT}/tv`);

if (LAUNCH_CHROME) {
  // Il controllo di Chrome parte sempre, anche se il primo tentativo fallisce: appena il problema si risolve
  // (l'altro Chrome chiuso, Chrome verificato o rilanciato) l'errore sparisce senza riavviare Salotto.
  let overlayOn = false;
  stopWatch = watchChrome((ok, why) => {
    if (ok) {
      running.ctx.setChromeError(null);
      if (!overlayOn) {
        overlayOn = true;
        // Overlay Home/Indietro nelle pagine dei siti (si ricollega da solo se Chrome si riapre).
        stopOverlay = startOverlay((action) => {
          if (action === "home") running.ctx.leaveSite();
          (action === "home" ? goHome() : goBack()).catch((e: Error) => console.error(`[overlay] ${action}: ${e.message}`));
        }, (id, url, fresh) => {
          if (isManagedTab(id)) void running.ctx.pageChanged(url, fresh);
        });
      }
      return;
    }
    // Identità non verificata (o Chrome non partito): nessun comando finché non è risolto; il server mostra l'errore.
    const msg = `Chrome non verificato: ${why}. Salotto non comanda nulla finché non è risolto.`;
    console.error(`[chrome] ${msg}`);
    running.ctx.setChromeError(msg);
  });
}

process.on("SIGINT", () => void quit());
process.on("SIGTERM", () => void quit());
