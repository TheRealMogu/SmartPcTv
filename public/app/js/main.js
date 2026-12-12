import { connect, ensureLocalToken, getToken, isLocal, on, readPairingFromHash, store } from "./net.js";
import { toast } from "./dom.js";
import { back, go, register, reset, setRootBack } from "./router.js";
import { h, icon } from "./dom.js";
import { setupKeepAwake } from "./wake.js";
import { trackpadScreen } from "../screens/trackpad.js";
import { keyboardScreen } from "../screens/keyboard.js";
import { settingsScreen } from "../screens/settings.js";
import { padSettingsScreen } from "../screens/padSettings.js";
import { quickKeysScreen } from "../screens/quickKeys.js";
import { systemScreen } from "../screens/system.js";
import { pairScreen } from "../screens/pair.js";
import { sitesScreen } from "../screens/sites.js";
import { backgroundScreen } from "../screens/background.js";
import { siteFormScreen } from "../screens/siteForm.js";
import { devicesScreen } from "../screens/devices.js";

register("trackpad", trackpadScreen);
register("keyboard", keyboardScreen);
register("settings", settingsScreen);
register("padSettings", padSettingsScreen);
register("quickKeys", quickKeysScreen);
register("system", systemScreen);
register("pair", pairScreen);
register("sites", sitesScreen);
register("siteForm", siteFormScreen);
register("background", backgroundScreen);
register("devices", devicesScreen);

on("error", (m) => toast(m.detail ? `${m.message}. ${m.detail}` : m.message, m.detail ? 7000 : 2200));
on("auth-failed", () => reset("pair", { error: store.everConnected || store.hadToken ? "Questo telefono non è più abbinato: inquadra di nuovo il QR sulla TV." : "" }));

store.hadToken = !!getToken();
const fromQr = await readPairingFromHash();
if (isLocal) await ensureLocalToken();
store.token = getToken();

// Sul PC (http://127.0.0.1:<porta>/app): impostazioni complete, con tasto Home per tornare alla TV.
if (isLocal) {
  document.body.classList.add("pc");
  const goHome = () => (location.href = "/tv");
  setRootBack(goHome);
  document.body.prepend(
    h(
      "header",
      { class: "homebar" },
      h("div", { class: "homebar-in" }, h("button", { class: "homebtn", onclick: goHome }, icon("home", 22), "Home"), h("div", { class: "homebar-t" }, "Impostazioni di Salotto")),
    ),
  );
  // Esc: chiude il foglio aperto (ci pensa il foglio) o torna indietro di una schermata.
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !document.getElementById("sheet").hidden) return;
    e.preventDefault();
    document.activeElement?.blur?.();
    back();
  });
}

if (store.token) {
  if (isLocal) {
    reset("settings");
    if (location.hash === "#nuovo-sito") {
      history.replaceState(null, "", location.pathname);
      go("sites");
      go("siteForm", {});
    }
  } else reset("trackpad");
  connect();
} else {
  reset("pair", { error: fromQr.error });
}
setupKeepAwake();
