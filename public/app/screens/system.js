import { confirmSheet, h, toast } from "../js/dom.js";
import { back, go } from "../js/router.js";
import { send } from "../js/net.js";

export function systemScreen() {
  localStorage.removeItem("salotto.system"); // dati di rete salvati dalle versioni precedenti: non servono più
  const power = (action, title, text, ok, danger) => async () => {
    if (!(await confirmSheet({ title, text, ok, danger }))) return;
    if (!send({ type: "power", action })) return toast("Non sono collegato al PC");
    toast(action === "quit" ? "Salotto si chiude" : action === "suspend" ? "Il PC va a riposo" : "Il PC si spegne", 3000);
  };
  const two = (t, d, onclick, danger) =>
    h("button", { class: "row two" + (danger ? " danger" : ""), onclick }, h("span", { class: "t" }, t), h("span", { class: "d" }, d));

  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head" }, h("button", { class: "link l", onclick: () => back() }, "Indietro"), h("div", { class: "title" }, "Sistema"), h("div", { class: "spacer" })),
    h(
      "div",
      { class: "scroll" },
      h("div", { class: "section", style: { marginTop: "20px" } }, "Alimentazione"),
      h(
        "div",
        { class: "list" },
        two("Sospendi", "Il PC si addormenta. Per riaccenderlo serve il tasto fisico", power("suspend", "Sospendere il PC?", "Il PC si addormenta e il telefono perde il collegamento. Per riaccenderlo serve il tasto fisico.", "Sospendi")),
        two("Esci da Salotto", "Chiude solo l'applicazione, il PC resta acceso", power("quit", "Uscire da Salotto?", "Si chiudono server e browser dedicato. Il PC resta acceso.", "Esci")),
        two("Spegni il PC", "Spegne il computer. Per riaccenderlo serve il tasto fisico", power("poweroff", "Spegnere il PC?", "Il computer si spegne. Per riaccenderlo serve il tasto fisico.", "Spegni", true), true),
      ),
      h("div", { class: "section" }, "Sicurezza"),
      h("div", { class: "list" }, h("button", { class: "row", onclick: () => go("devices") }, "Dispositivi abbinati")),
    ),
  );
  return { el };
}
