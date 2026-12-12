import { confirmSheet, h, icon, toast } from "../js/dom.js";
import { back } from "../js/router.js";
import { api, on } from "../js/net.js";
import { showPairingSheet } from "../js/qrsheet.js";

const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return "mai";
  const mins = Math.round((Date.now() - +d) / 60000);
  if (mins < 2) return "adesso";
  if (mins < 60) return `${mins} min fa`;
  return d.toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** Dispositivi abbinati: "Questo PC" e i telefoni, con Rimuovi e "Abbina un altro telefono". */
export function devicesScreen() {
  const list = h("div", { class: "list" });
  const draw = (devices) => {
    list.replaceChildren(
      ...devices.map((d) =>
        h(
          "div",
          { class: "row" },
          h("div", { class: "ico" }, icon(d.kind === "pc" ? "system" : "phone", 20)),
          h(
            "div",
            { class: "grow" },
            h("div", { style: { fontWeight: 500 } }, d.name),
            h("div", { style: { fontSize: "13px", color: "var(--text-2)" } }, d.online ? "Collegato adesso" : `Ultimo accesso: ${when(d.lastSeenAt)}`),
          ),
          d.kind === "phone"
            ? h(
                "button",
                {
                  class: "link",
                  "aria-label": `Rimuovi ${d.name}`,
                  style: { color: "var(--destructive)", minWidth: "72px" },
                  onclick: async () => {
                    if (!(await confirmSheet({ title: `Rimuovere ${d.name}?`, text: "Il telefono non potrà più comandare Salotto finché non lo abbini di nuovo con un QR.", ok: "Rimuovi", danger: true }))) return;
                    try {
                      await api(`/api/devices/${d.id}`, { method: "DELETE" });
                      toast("Dispositivo rimosso");
                    } catch {
                      toast("Non riesco a rimuoverlo");
                    }
                    await load();
                  },
                },
                "Rimuovi",
              )
            : null,
        ),
      ),
    );
  };
  async function load() {
    try {
      draw(await api("/api/devices"));
    } catch {
      /* il collegamento è perso: la schermata si aggiorna alla riconnessione */
    }
  }
  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head" }, h("button", { class: "link l", onclick: () => back() }, "Indietro"), h("div", { class: "title" }, "Dispositivi"), h("div", { class: "spacer" })),
    h(
      "div",
      { class: "scroll" },
      list,
      h("div", { style: { marginTop: "16px" } }, h("button", { class: "cta", style: { width: "100%" }, onclick: () => showPairingSheet() }, "Abbina un altro telefono")),
      h("div", { class: "note" }, "Un telefono abbinato si ricollega da solo. Se lo togli da qui dovrà inquadrare di nuovo il QR (valido 5 minuti)."),
    ),
  );
  const off = on("state", () => load());
  void load();
  return { el, destroy: off };
}
