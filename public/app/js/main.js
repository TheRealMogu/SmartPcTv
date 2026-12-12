import { connect, ensureLocalToken, getToken, isLocal, on, readPairingFromHash, store } from "./net.js";
import { toast } from "./dom.js";
import { register, reset } from "./router.js";
import { setupKeepAwake } from "./wake.js";
import { trackpadScreen } from "../screens/trackpad.js";
import { keyboardScreen } from "../screens/keyboard.js";
import { settingsScreen } from "../screens/settings.js";
import { padSettingsScreen } from "../screens/padSettings.js";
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

if (store.token) {
  reset("trackpad");
  connect();
} else {
  reset("pair", { error: fromQr.error });
}
setupKeepAwake();
