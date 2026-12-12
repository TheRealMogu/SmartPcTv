import { h } from "../js/dom.js";
import { back } from "../js/router.js";
import { api, on, store } from "../js/net.js";
import { iconEl } from "./sites.js";

/** Impostazioni → Tasti rapidi: mostra/nascondi la riga e scegli i siti (predefinito: tutti). */
export function quickKeysScreen() {
  const cur = () => store.state?.settings?.quickKeys ?? { enabled: true, ids: null };
  const save = (next) => api("/api/settings", { method: "PUT", json: { quickKeys: next } }).catch(() => {});

  const mkSwitch = (checked, label, onchange) => {
    const input = h("input", { type: "checkbox", "aria-label": label, onchange: (e) => onchange(e.target.checked) });
    input.checked = checked;
    return h("span", { class: "switch" }, input, h("i"));
  };

  const body = h("div", null);
  const draw = () => {
    const qk = cur();
    const sites = store.state?.sites ?? [];
    const chosen = (id) => qk.ids === null || qk.ids.includes(id);
    const toggle = (id, on) => {
      const base = qk.ids ?? sites.map((x) => x.id);
      const ids = on ? [...new Set([...base, id])] : base.filter((x) => x !== id);
      // Tutti selezionati = "tutti", così un sito aggiunto dopo compare da solo.
      save({ enabled: qk.enabled, ids: sites.every((x) => ids.includes(x.id)) ? null : ids });
    };
    body.replaceChildren(
      h("div", { class: "fields", style: { marginTop: "24px" } }, h("div", { class: "field" }, h("label", { style: { flex: 1, width: "auto", color: "var(--text)" } }, "Mostra i tasti rapidi"), mkSwitch(qk.enabled, "Mostra i tasti rapidi", (v) => save({ enabled: v, ids: qk.ids })))),
      h("div", { class: "note" }, "Una riga di siti sotto il selettore Trackpad / Frecce: un tocco apre il sito, come dalla home."),
      qk.enabled ? h("div", { class: "section" }, "Siti nella riga") : null,
      qk.enabled
        ? h(
            "div",
            { class: "list" },
            ...sites.map((x) => h("div", { class: "row" }, iconEl(x), h("div", { class: "grow" }, x.name), mkSwitch(chosen(x.id), x.name, (v) => toggle(x.id, v)))),
          )
        : null,
    );
  };
  draw();
  const off = on("state", () => !document.activeElement?.closest?.(".switch") && draw());
  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head" }, h("button", { class: "link l", onclick: () => back() }, "Indietro"), h("div", { class: "title" }, "Tasti rapidi"), h("div", { class: "spacer" })),
    h("div", { class: "scroll" }, body),
  );
  return { el, destroy: off };
}
