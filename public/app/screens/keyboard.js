import { h } from "../js/dom.js";
import { back } from "../js/router.js";
import { send } from "../js/net.js";
import { createTrackpad } from "../js/trackpad.js";
import { diffText } from "../js/textdiff.js";
import { statusLine } from "./trackpad.js";

export function keyboardScreen() {
  const status = statusLine();
  let sent = "";
  let composing = false;

  const input = h("input", {
    type: "text",
    "aria-label": "Testo da inviare al sito",
    autocomplete: "off",
    autocapitalize: "none",
    autocorrect: "off",
    spellcheck: "false",
    enterkeyhint: "send",
    inputmode: "text",
  });

  const sync = () => {
    const { del, add } = diffText(sent, input.value);
    for (let i = 0; i < del; i++) send({ type: "key", key: "Backspace" });
    if (add) send({ type: "text", text: add });
    sent = input.value;
  };
  const submit = () => {
    sync();
    send({ type: "key", key: "Enter" });
    input.value = "";
    sent = "";
    input.focus();
  };

  input.addEventListener("compositionstart", () => (composing = true));
  input.addEventListener("compositionend", () => {
    composing = false;
    sync();
  });
  input.addEventListener("input", () => !composing && sync());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Backspace" && input.value === "") {
      send({ type: "key", key: "Backspace" }); // campo vuoto qui, ma la TV può avere altro testo
    }
  });

  const mini = h(
    "div",
    { class: "pad mini", role: "application", "aria-label": "Trackpad" },
    h("div", null, "Il trackpad resta attivo"),
  );
  const tp = createTrackpad(mini);

  const el = h(
    "div",
    { class: "screen kb" },
    h("div", { class: "head" }, status.el, h("button", { class: "link r", onclick: () => back() }, "Fine")),
    h("div", { class: "kbrow" }, input, h("button", { type: "button", onclick: submit }, "Invia")),
    h("div", { class: "note", style: { marginTop: "10px" } }, "Il testo compare subito nel campo aperto sulla TV"),
    mini,
  );

  // La tastiera di iOS riduce l'area visibile: la schermata la segue.
  const vv = window.visualViewport;
  const fit = () => {
    document.documentElement.style.setProperty("--vvh", `${vv ? vv.height : innerHeight}px`);
    scrollTo(0, 0);
  };
  vv?.addEventListener("resize", fit);
  vv?.addEventListener("scroll", fit);
  fit();

  return {
    el,
    onShow: () => input.focus(), // dentro il tocco che ha aperto la schermata: iOS apre la tastiera
    destroy() {
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
      document.documentElement.style.removeProperty("--vvh");
      tp.destroy();
      status.destroy();
    },
  };
}
