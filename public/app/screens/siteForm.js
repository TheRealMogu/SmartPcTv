import { confirmSheet, domainOf, h, toast } from "../js/dom.js";
import { back } from "../js/router.js";
import { api, on, store } from "../js/net.js";
import { blobUrl } from "../../shared/session.js";

const MONO = (name) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  if (!w.length) return "?";
  let o = (w.length === 1 ? [...w[0]].slice(0, 1) : w.slice(0, 2).map((x) => [...x][0])).join("").toUpperCase();
  if (w.length === 1 && name.trim().endsWith("+")) o += "+";
  return o;
};
const lines = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
const when = (iso) => (iso ? new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "mai");

/** Nuovo sito (senza id) o Modifica sito (con id). */
export function siteFormScreen(params) {
  const editing = !!params.id;
  let data = { name: "", url: "", dynamic: false, domainPattern: "", signature: "", fallbackUrls: [], referencePages: [], history: [], lastGoodUrl: null, lastResolvedAt: null, iconUrl: null, useSiteNav: false, zoom: 100 };

  const err = h("div", { class: "err" });
  const name = h("input", { type: "text", placeholder: "Nome del sito", autocomplete: "off", autocapitalize: "words", "aria-label": "Nome" });
  const url = h("input", { type: "url", inputmode: "url", placeholder: "indirizzo.com", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", "aria-label": "Indirizzo" });
  const prevIcon = h("div", { class: "icon big", style: { background: "#2E3440" } }, "?");
  const prevCap = h("div", { class: "cap" }, "Anteprima. L'icona vera arriva dopo il salvataggio, altrimenti resta la sigla.");
  const dyn = h("input", { type: "checkbox", "aria-label": "Dominio dinamico" });
  const siteNav = h("input", { type: "checkbox", "aria-label": "Usa navigazione del sito" });
  const zoom = h("select", { "aria-label": "Zoom" }, ...[90, 100, 110, 125, 150, 175, 200].map((z) => h("option", { value: String(z) }, `${z}%`)));
  const signature = h("input", { type: "text", placeholder: "Parole che compaiono nel sito", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "Firma" });
  const pattern = h("input", { type: "text", placeholder: "nomesito\\.[a-z]{2,}", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", "aria-label": "Schema del dominio" });
  const fallback = h("textarea", { rows: 3, placeholder: "Un indirizzo per riga", autocapitalize: "none", autocorrect: "off", spellcheck: "false", "aria-label": "Indirizzi di riserva" });
  const refs = h("textarea", { rows: 3, placeholder: "Un indirizzo per riga", autocapitalize: "none", autocorrect: "off", spellcheck: "false", "aria-label": "Pagine di riferimento" });
  const dynBox = h("div", { hidden: true });
  const addrBox = h("div", { hidden: true });
  const stepsBox = h("div", null);
  const save = h("button", { class: "link r", onclick: () => submit() }, "Salva");

  const drawPreview = () => {
    const n = name.value || "?";
    prevIcon.textContent = data.iconUrl ? "" : MONO(n);
    prevIcon.style.backgroundImage = "";
    if (data.iconUrl) blobUrl(data.iconUrl).then((u) => { prevIcon.style.backgroundImage = `url("${u}")`; }, () => { prevIcon.textContent = MONO(n); });
    prevIcon.style.backgroundSize = "cover";
    save.disabled = !name.value.trim() || !url.value.trim();
  };
  for (const i of [name, url, signature, pattern]) i.addEventListener("keydown", (e) => e.key === "Enter" && !save.disabled && (e.preventDefault(), submit()));
  name.addEventListener("input", () => {
    drawPreview();
    if (dyn.checked && !pattern.dataset.touched) pattern.value = suggestPattern();
  });
  url.addEventListener("input", drawPreview);
  pattern.addEventListener("input", () => (pattern.dataset.touched = "1"));
  const suggestPattern = () => {
    const base = (domainOf(url.value || "") || name.value).split(".")[0].toLowerCase().replace(/[^a-z0-9-]/g, "");
    return base ? `${base}\\.[a-z]{2,}` : "";
  };
  dyn.addEventListener("change", () => {
    dynBox.hidden = !dyn.checked;
    if (dyn.checked) {
      if (!pattern.value) pattern.value = suggestPattern();
      if (!signature.value) signature.value = name.value.trim();
    }
  });

  const field = (label, input) => h("div", { class: "field" }, h("label", null, label), input);
  const col = (label, input) => h("div", { class: "field col" }, h("label", { style: { fontSize: "13px", color: "var(--text-2)" } }, label), input);

  dynBox.append(
    h("div", { class: "section" }, "Dominio dinamico"),
    h("div", { class: "fields", style: { marginTop: "10px" } }, field("Firma", signature), field("Schema", pattern), col("Indirizzi di riserva", fallback), col("Pagine di riferimento (opzionale)", refs)),
    h("div", { class: "note" }, "L'indirizzo che scrivi tu si apre sempre, se risponde. La firma serve a riconoscere il sito giusto quando se ne cerca uno nuovo: una pagina trovata senza queste parole non viene mai aperta."),
  );

  const drawAddresses = () => {
    addrBox.hidden = !editing || !data.dynamic;
    const hist = data.history ?? [];
    addrBox.replaceChildren(
      h("div", { class: "section" }, "Indirizzi"),
      h(
        "div",
        { class: "list", style: { marginTop: "10px" } },
        h("div", { class: "row kv" }, h("span", { class: "k" }, "Attuale"), h("span", null, domainOf(data.lastGoodUrl || data.url))),
        h("div", { class: "row kv" }, h("span", { class: "k" }, "Ultimo aggiornamento"), h("span", null, when(data.lastResolvedAt))),
        hist.length
          ? h("div", { class: "hist" }, ...hist.map((e) => h("div", null, h("span", null, domainOf(e.url)), h("span", null, `${e.successes}× · ${when(e.lastSuccessAt)}`))))
          : h("div", { class: "hist" }, "Nessun indirizzo nello storico."),
      ),
      h(
        "div",
        { style: { display: "flex", gap: "10px", marginTop: "12px" } },
        h("button", { class: "cta sq", style: { flex: 1, height: "48px" }, onclick: findNow }, "Cerca ora"),
        h("button", { class: "cta sq", style: { flex: 1, height: "48px" }, onclick: clearHist }, "Svuota storico"),
      ),
    );
  };

  async function findNow(e) {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = "Cerco…";
    try {
      const r = await api(`/api/sites/${params.id}/resolve`, { method: "POST" });
      toast(r.ok ? (r.changed ? `Nuovo indirizzo: ${domainOf(r.url)}` : "L'indirizzo è ancora valido") : "Nessun indirizzo valido trovato", 3000);
      showSteps(r.steps, r.detail);
      await load();
    } catch (e) {
      toast("Ricerca non riuscita");
    }
  }
  /** Sotto i bottoni: cosa è stato provato, anche quando la ricerca va a buon fine. */
  function showSteps(steps, detail) {
    stepsBox.replaceChildren();
    if (!steps?.length) return;
    stepsBox.append(h("div", { class: "section" }, "Cosa è stato provato"));
    const tried = steps.filter((x) => x.state !== "skip");
    stepsBox.append(h("div", { class: "note" }, detail || `Provato: ${tried.map((x) => `${x.label} ${x.state}`).join(", ")}`));
  }
  async function clearHist() {
    await api(`/api/sites/${params.id}/history`, { method: "DELETE" }).catch(() => {});
    await load();
  }

  const fill = () => {
    name.value = data.name;
    url.value = data.url;
    dyn.checked = !!data.dynamic;
    siteNav.checked = !!data.useSiteNav;
    zoom.value = String(data.zoom ?? 100);
    signature.value = data.signature;
    pattern.value = data.domainPattern;
    if (data.domainPattern) pattern.dataset.touched = "1";
    fallback.value = data.fallbackUrls.join("\n");
    refs.value = data.referencePages.join("\n");
    dynBox.hidden = !data.dynamic;
    drawAddresses();
    drawPreview();
  };
  async function load() {
    if (!editing) return fill();
    try {
      data = await api(`/api/sites/${params.id}`);
      fill();
    } catch {
      toast("Sito non trovato");
      back();
    }
  }

  async function submit() {
    err.textContent = "";
    const body = {
      name: name.value,
      url: url.value,
      dynamic: dyn.checked,
      useSiteNav: siteNav.checked,
      zoom: Number(zoom.value),
      signature: dyn.checked ? signature.value : "",
      domainPattern: dyn.checked ? pattern.value : "",
      fallbackUrls: dyn.checked ? lines(fallback.value) : [],
      referencePages: dyn.checked ? lines(refs.value) : [],
    };
    save.disabled = true;
    try {
      await api(editing ? `/api/sites/${params.id}` : "/api/sites", { method: editing ? "PUT" : "POST", json: body });
      back();
    } catch (e) {
      err.textContent = e.message;
      save.disabled = false;
    }
  }

  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head" }, h("button", { class: "link l", onclick: () => back() }, "Annulla"), h("div", { class: "title" }, editing ? "Modifica sito" : "Nuovo sito"), save),
    h(
      "div",
      { class: "scroll" },
      h("div", { class: "preview" }, prevIcon, prevCap),
      h("div", { class: "fields", style: { marginTop: "24px" } }, field("Nome", name), field("Indirizzo", url), h("div", { class: "field" }, h("label", { style: { flex: 1, width: "auto", color: "var(--text)" } }, "Dominio dinamico"), h("span", { class: "switch" }, dyn, h("i"))), h("div", { class: "field" }, h("label", { style: { flex: 1, width: "auto", color: "var(--text)" } }, "Usa navigazione del sito"), h("span", { class: "switch" }, siteNav, h("i"))), h("div", { class: "field" }, h("label", { style: { flex: 1, width: "auto", color: "var(--text)" } }, "Zoom"), zoom)),
      h("div", { class: "note" }, "Per i siti con frecce e tasto OK propri (menu, player). Acceso: le frecce del telefono mandano i tasti freccia veri invece del focus di Salotto."),
      err,
      dynBox,
      addrBox,
      stepsBox,
      editing
        ? h(
            "div",
            { class: "list", style: { marginTop: "28px" } },
            h(
              "button",
              {
                class: "row danger",
                onclick: async () => {
                  if (!(await confirmSheet({ title: `Rimuovere ${data.name}?`, ok: "Rimuovi", danger: true }))) return;
                  await api(`/api/sites/${params.id}`, { method: "DELETE" }).catch(() => {});
                  back();
                },
              },
              "Rimuovi sito",
            ),
          )
        : null,
    ),
  );
  const off = on("state", () => editing && !document.activeElement?.closest?.(".fields") && load());
  void load();
  return { el, destroy: off };
}
