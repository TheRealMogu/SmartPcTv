import { h } from "../js/dom.js";
import { back } from "../js/router.js";
import { api, store } from "../js/net.js";
import { fingerPxForWidth } from "../js/surface.js";
import { sensLabel } from "./settings.js";

export function padSettingsScreen() {
  let level = store.state?.settings?.sensitivity ?? 5;
  const val = h("span", null, sensLabel(level));
  const out = h("div", { class: "note" }, "");
  const upd = () => {
    val.textContent = sensLabel(level);
    out.textContent = `Circa ${fingerPxForWidth(level)} px di dito per attraversare tutta la larghezza dello schermo.`;
  };
  upd();
  let t = 0;
  const range = h("input", {
    type: "range",
    min: 1,
    max: 10,
    step: 1,
    value: level,
    "aria-label": "Sensibilità del trackpad",
    oninput: (e) => {
      level = Number(e.target.value);
      upd();
      clearTimeout(t);
      t = setTimeout(() => api("/api/settings", { method: "PUT", json: { sensitivity: level } }).catch(() => {}), 250);
    },
  });
  const el = h(
    "div",
    { class: "screen" },
    h(
      "div",
      { class: "head" },
      h("button", { class: "link l", onclick: () => back() }, "Indietro"),
      h("div", { class: "title" }, "Trackpad"),
      h("div", { class: "spacer" }),
    ),
    h("div", { class: "slider", style: { marginTop: "28px" } }, h("div", { class: "top" }, h("span", null, "Sensibilità"), val), range),
    h("div", { class: "note", style: { marginTop: "8px" } }, "Bassa: movimenti precisi. Alta: bastano gesti brevi per attraversare lo schermo."),
    out,
  );
  return { el };
}
