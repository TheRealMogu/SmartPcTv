import { confirmSheet, h, icon, toast } from "../js/dom.js";
import { back, go } from "../js/router.js";
import { api, on, store } from "../js/net.js";
import { blobUrl } from "../../shared/session.js";

/** Tessera piccola: icona vera se c'è, altrimenti sigla su sfondo scuro. */
export function iconEl(site, cls = "icon") {
  const el = h("div", { class: cls, style: { background: site.color } }, site.iconUrl ? null : site.monogram);
  if (site.iconUrl) {
    el.classList.add("small-img");
    el.style.backgroundColor = site.color;
    el.style.backgroundSize = "cover";
    // L'icona sta dietro al token: si scarica con l'intestazione.
    blobUrl(site.iconUrl).then((u) => { el.style.backgroundImage = `url("${u}")`; }, () => { el.classList.remove("small-img"); el.textContent = site.monogram; });
  }
  return el;
}

export function sitesScreen() {
  const list = h("div", { class: "sites" });
  let dragging = false;
  let sites = [];

  const saveOrder = () => {
    const ids = [...list.children].map((r) => r.dataset.id);
    api("/api/sites-order", { method: "PUT", json: { ids } }).catch(() => toast("Non sono riuscito a salvare l'ordine"));
  };

  const startDrag = (row, e) => {
    e.preventDefault();
    dragging = true;
    row.classList.add("drag");
    // Gli eventi si ascoltano sulla finestra: spostando la riga nel DOM la maniglia perde la "cattura" del puntatore.
    const grip = window;
    const startY = e.clientY;
    const onMove = (ev) => {
      row.style.transform = `translateY(${ev.clientY - startY}px)`;
      const rect = row.getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      for (const other of [...list.children]) {
        if (other === row) continue;
        const r = other.getBoundingClientRect();
        const om = r.top + r.height / 2;
        const before = other.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING; // other viene prima di row
        if (before && mid < om) swap(other, true);
        else if (!before && mid > om) swap(other, false);
      }
    };
    // Sposta la riga nel DOM e compensa la traslazione, così resta sotto il dito.
    const swap = (other, up) => {
      const h0 = row.getBoundingClientRect().top;
      up ? list.insertBefore(row, other) : list.insertBefore(row, other.nextSibling);
      const h1 = row.getBoundingClientRect().top;
      const cur = parseFloat(row.style.transform.replace(/[^-\d.]/g, "")) || 0;
      row.style.transform = `translateY(${cur - (h1 - h0)}px)`;
      baseShift += h1 - h0;
    };
    let baseShift = 0;
    const end = () => {
      grip.removeEventListener("pointermove", onMove);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      row.classList.remove("drag");
      row.style.transform = "";
      dragging = false;
      saveOrder();
    };
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  };

  /** Tastiera: freccia su o giù sulla maniglia sposta la riga e salva l'ordine. */
  const moveByKey = (row, e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const other = e.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
    if (!other || !other.dataset.id) return;
    e.key === "ArrowUp" ? list.insertBefore(row, other) : list.insertBefore(row, other.nextSibling);
    row.querySelector(".grip").focus();
    saveOrder();
  };

  const rowFor = (s) => {
    const row = h(
      "div",
      { class: "site", "data-id": s.id },
      h("button", { class: "grip", "aria-label": `Sposta ${s.name}: trascina, oppure frecce su e giù`, onkeydown: (e) => moveByKey(row, e) }, icon("grip", 20)),
      iconEl(s),
      h("button", { class: "info", onclick: () => go("siteForm", { id: s.id }) }, h("div", { class: "nm" }, s.name), h("div", { class: "dm" }, s.domain)),
      h(
        "button",
        {
          class: "rm",
          "aria-label": `Rimuovi ${s.name}`,
          onclick: async () => {
            if (!(await confirmSheet({ title: `Rimuovere ${s.name}?`, text: "Sparisce dalla home della TV.", ok: "Rimuovi", danger: true }))) return;
            api(`/api/sites/${s.id}`, { method: "DELETE" }).catch(() => toast("Non sono riuscito a rimuoverlo"));
          },
        },
        icon("minus", 24),
      ),
    );
    row.querySelector(".grip").addEventListener("pointerdown", (e) => startDrag(row, e));
    return row;
  };

  const paint = () => {
    if (dragging) return;
    sites = store.state?.sites ?? [];
    list.replaceChildren(...sites.map(rowFor));
    if (sites.length === 0) list.append(h("div", { class: "hist", style: { padding: "24px 16px", textAlign: "center" } }, "Nessun sito. Aggiungine uno."));
  };
  paint();
  const off = on("state", paint);

  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head" }, h("button", { class: "link l", onclick: () => back() }, "Indietro"), h("div", { class: "title" }, "I miei siti"), h("div", { class: "spacer" })),
    h("div", { class: "scroll" }, list, h("div", { class: "note" }, "Trascina le righe per cambiare l'ordine nella home.")),
    h("button", { class: "cta", style: { marginTop: "12px" }, onclick: () => go("siteForm", {}) }, icon("plus", 20), "Aggiungi sito"),
  );
  return { el, destroy: off };
}
