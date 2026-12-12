import { confirmSheet, h, toast } from "../js/dom.js";
import { back } from "../js/router.js";
import { api, send, store } from "../js/net.js";

const CACHE = "salotto.system";

/** Con il PC sospeso il server non risponde: si tengono gli ultimi dati letti. */
function cached() {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? "null");
  } catch {
    return null;
  }
}

export function systemScreen() {
  const info = cached() ?? {};
  const ipV = h("span", null, info.ip ?? "—");
  const macV = h("span", null, info.mac ?? "—");
  const bcV = h("span", null, info.broadcast ?? "—");
  const paint = (i) => {
    ipV.textContent = i.ip ?? "—";
    macV.textContent = i.mac ?? "—";
    bcV.textContent = i.broadcast ?? "—";
  };
  api("/api/system")
    .then((i) => {
      localStorage.setItem(CACHE, JSON.stringify(i));
      paint(i);
    })
    .catch(() => {});

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copiato");
    } catch {
      toast("Tieni premuto il testo per copiarlo");
    }
  };

  const power = (action, title, text, ok, danger) => async () => {
    if (!(await confirmSheet({ title, text, ok, danger }))) return;
    if (!send({ type: "power", action })) return toast("Non sono collegato al PC");
    toast(action === "quit" ? "Salotto si chiude" : action === "suspend" ? "Il PC va a riposo" : "Il PC si spegne", 3000);
  };
  const two = (t, d, onclick, danger) =>
    h("button", { class: "row two" + (danger ? " danger" : ""), onclick }, h("span", { class: "t" }, t), h("span", { class: "d" }, d));
  const kv = (k, v, extra) => h("div", { class: "row kv" }, h("span", { class: "k" }, k), h("span", { style: { display: "flex", alignItems: "center", gap: "4px" } }, v, extra));
  const copyBtn = (get) => h("button", { class: "link", style: { minWidth: "56px", fontSize: "15px" }, onclick: () => copy(get()) }, "Copia");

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
        two("Sospendi", "Il PC si addormenta, lo riaccendi dal telefono", power("suspend", "Sospendere il PC?", "Il PC si addormenta e il telefono perde il collegamento. Per riaccenderlo serve Wake-on-LAN.", "Sospendi")),
        two("Esci da Salotto", "Chiude solo l'applicazione, il PC resta acceso", power("quit", "Uscire da Salotto?", "Si chiudono server e browser dedicato. Il PC resta acceso.", "Esci")),
        two("Spegni il PC", "Spegne il computer. Per riaccenderlo serve il tasto fisico", power("poweroff", "Spegnere il PC?", "Il computer si spegne. Per riaccenderlo serve il tasto fisico.", "Spegni", true), true),
      ),
      h("div", { class: "section" }, "Accensione dal telefono"),
      h("div", { class: "list" }, kv("Indirizzo", ipV), kv("MAC", macV, copyBtn(() => macV.textContent)), kv("Broadcast", bcV)),
      h("div", { class: "note" }, "Per accenderlo serve un'app Wake-on-LAN sul telefono. Qui trovi i dati da inserire."),
      h("div", { class: "section" }, "Sicurezza"),
      h(
        "div",
        { class: "list" },
        h(
          "button",
          {
            class: "row",
            onclick: async () => {
              if (!(await confirmSheet({ title: "Rigenerare il codice?", text: "I telefoni collegati vanno ricollegati con il nuovo QR che comparirà sulla TV.", ok: "Rigenera", danger: true }))) return;
              try {
                await api("/api/token/regenerate", { method: "POST" });
              } catch {
                /* il nostro codice non vale più: è normale */
              }
            },
          },
          "Rigenera il codice di collegamento",
        ),
      ),
    ),
  );
  return { el };
}
