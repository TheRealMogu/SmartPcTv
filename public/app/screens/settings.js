import { h, icon } from "../js/dom.js";
import { back, go, has } from "../js/router.js";
import { store } from "../js/net.js";

export const sensLabel = (l) => (l <= 3 ? "Sensibilità bassa" : l <= 7 ? "Sensibilità media" : "Sensibilità alta");

function bgName(bg) {
  if (!bg) return "";
  if (bg.kind === "photo") return "Foto";
  const names = { "#0B0B0D": "Nero", "#14161B": "Grafite", "#101A2B": "Notte blu", "#1A1226": "Viola scuro", "#0F1F1A": "Verde scuro", "#241513": "Bordeaux" };
  return names[bg.color] ?? "Tinta unita";
}

function quickLabel(s) {
  const qk = s.settings?.quickKeys;
  if (qk && !qk.enabled) return "Nascosti";
  return qk?.ids ? `${qk.ids.filter((id) => s.sites?.some((x) => x.id === id)).length} siti` : "Tutti i siti";
}

function row(ico, label, value, screen) {
  return h(
    "button",
    { class: "row", onclick: () => go(screen) },
    h("div", { class: "ico" }, icon(ico, 20)),
    h("div", { class: "grow" }, label),
    h("div", { class: "val" }, value),
    icon("chev", 16, "chev"),
  );
}

export function settingsScreen() {
  const s = store.state ?? {};
  const rows = [];
  if (has("sites")) rows.push(row("grid", "I miei siti", `${s.sites?.length ?? 0} siti`, "sites"));
  if (has("background")) rows.push(row("image", "Sfondo", bgName(s.background), "background"));
  rows.push(row("pad", "Trackpad", sensLabel(s.settings?.sensitivity ?? 5), "padSettings"));
  rows.push(row("grid", "Tasti rapidi", quickLabel(s), "quickKeys"));
  rows.push(row("phone", "Dispositivi", `${s.pairedPhones ?? 0} ${s.pairedPhones === 1 ? "telefono" : "telefoni"}`, "devices"));
  rows.push(row("system", "Sistema", store.connected ? "Collegato" : "Non collegato", "system"));
  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head big" }, h("h1", null, "Impostazioni"), h("button", { class: "link r", onclick: () => back() }, "Fine")),
    h("div", { class: "list" }, ...rows),
    h("div", { class: "note", style: { marginTop: "12px" } }, "Le modifiche si vedono subito sulla TV."),
  );
  return { el };
}
