// Foglio della tastiera: un campo che scrive sul PC mentre digiti, Chiudi e Invio.
// Con un sito aperto sulla TV c'è anche la riga Zoom (− e +), che vale per il dominio della pagina.
import { h } from "./dom.js";
import { on, send, store } from "./net.js";
import { diffText } from "./textdiff.js";

/** Apre il foglio (dentro il tocco: iOS apre la tastiera solo così). Ritorna la funzione che lo chiude. */
export function openKeyboard() {
  const wrap = document.getElementById("sheet");
  let sent = "";
  let composing = false;

  const input = h("input", {
    type: "text",
    "aria-label": "Testo da scrivere sul PC",
    placeholder: "Scrivi: compare sulla TV",
    autocomplete: "off",
    autocapitalize: "none",
    autocorrect: "off",
    spellcheck: "false",
    enterkeyhint: "send",
  });
  const sync = () => {
    if (!store.connected) return; // al prossimo carattere si manda tutta la differenza
    const { del, add } = diffText(sent, input.value);
    for (let i = 0; i < del; i++) send({ type: "key", key: "Backspace" });
    // Il server accetta al massimo 500 caratteri per messaggio.
    const chars = Array.from(add);
    for (let i = 0; i < chars.length; i += 200) send({ type: "text", text: chars.slice(i, i + 200).join("") });
    sent = input.value;
  };
  input.addEventListener("compositionstart", () => (composing = true));
  input.addEventListener("compositionend", () => {
    composing = false;
    sync();
  });
  input.addEventListener("input", () => !composing && sync());

  // La tastiera di iOS copre il fondo della pagina: il foglio sale sopra.
  const vv = window.visualViewport;
  const fit = () => {
    wrap.style.paddingBottom = vv ? `${Math.max(0, innerHeight - vv.height - vv.offsetTop)}px` : "";
  };

  // Zoom della pagina sulla TV: i tasti non tolgono il fuoco al campo (la tastiera del telefono resta aperta).
  const level = h("span", { class: "v", role: "status", "aria-live": "polite" }, "");
  const zbtn = (dir, label, text) => h("button", { class: "opt", type: "button", "aria-label": label, onpointerdown: (e) => e.preventDefault(), onclick: () => send({ type: "zoom", dir }) }, text);
  const zoomRow = h("div", { class: "kzoom" }, h("span", { class: "t" }, "Zoom"), level, h("div", { class: "opts" }, zbtn(-1, "Zoom meno", "−"), zbtn(1, "Zoom più", "+")));
  const paintZoom = (st = store.state) => {
    const site = st?.currentSiteId ?? null;
    zoomRow.hidden = site === null;
    level.textContent = site === null ? "" : `${st.currentZoom}%`;
  };
  paintZoom();
  const offState = on("state", (st) => paintZoom(st));
  const offResult = on("result", (r) => {
    if (r.cmd !== "zoom") return;
    if (r.ok) level.textContent = `${r.percent}%`;
    else level.textContent = r.message ?? "";
  });

  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    offState();
    offResult();
    removeEventListener("keydown", onKey);
    vv?.removeEventListener("resize", fit);
    vv?.removeEventListener("scroll", fit);
    wrap.style.paddingBottom = "";
    wrap.onclick = null;
    wrap.hidden = true;
    wrap.replaceChildren();
    scrollTo(0, 0);
  };
  const enter = () => {
    sync();
    send({ type: "key", key: "Enter" });
    close();
  };
  const onKey = (e) => e.key === "Escape" && close();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      enter();
    } else if (e.key === "Backspace" && input.value === "") {
      send({ type: "key", key: "Backspace" }); // qui il campo è vuoto, sul PC può esserci altro testo
    }
  });

  wrap.replaceChildren(
    h(
      "div",
      { class: "sheet kbd", role: "dialog", "aria-modal": "true", "aria-label": "Tastiera" },
      input,
      zoomRow,
      h("div", { class: "two" }, h("button", { class: "btn", type: "button", onclick: close }, "Chiudi"), h("button", { class: "btn primary", type: "button", onclick: enter }, "Invio")),
    ),
  );
  wrap.onclick = (e) => e.target === wrap && close();
  wrap.hidden = false;
  addEventListener("keydown", onKey);
  vv?.addEventListener("resize", fit);
  vv?.addEventListener("scroll", fit);
  fit();
  input.focus();
  return close;
}
