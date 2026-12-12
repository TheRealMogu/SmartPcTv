import { h } from "../js/dom.js";
import { connect, pairWithCode, store } from "../js/net.js";
import { reset } from "../js/router.js";

/** Primo collegamento (o codice cambiato): si inquadra il QR oppure si scrive il codice. */
export function pairScreen(params) {
  const err = h("div", { class: "err" }, params.error ?? "");
  const input = h("input", {
    type: "text",
    "aria-label": "Codice di collegamento",
    placeholder: "ABCD-EFGH-IJKL-MNOP",
    autocomplete: "off",
    autocapitalize: "characters",
    autocorrect: "off",
    spellcheck: "false",
    style: { height: "56px", borderRadius: "16px", border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", fontSize: "18px", padding: "0 16px", outline: "none", letterSpacing: ".06em" },
  });
  const go = async () => {
    const v = input.value.replace(/[^A-Za-z0-9]/g, "");
    if (v.length < 16) {
      err.textContent = "Il codice ha 16 caratteri.";
      return;
    }
    err.textContent = "";
    try {
      await pairWithCode(v);
    } catch (e) {
      err.textContent = e.status === 429 ? "Troppi tentativi: riprova tra un minuto." : "Codice errato o scaduto (vale 5 minuti). Ne serve uno nuovo dalla TV.";
      return;
    }
    store.token = localStorage.getItem("salotto.token");
    reset("trackpad");
    connect();
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && go());
  const el = h(
    "div",
    { class: "screen" },
    h(
      "div",
      { class: "center" },
      h("h1", null, "Collega il telefono"),
      h("p", null, "Sulla TV tocca il tasto QR e inquadra il codice con la fotocamera. Oppure scrivi qui il codice che la TV mostra (vale 5 minuti)."),
      input,
      err,
      h("button", { class: "cta", onclick: go }, "Collega"),
    ),
  );
  return { el };
}
