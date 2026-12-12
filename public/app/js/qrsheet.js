import { api, on, store } from "./net.js";
import { h, toast } from "./dom.js";

const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Foglio con un QR nuovo per abbinare un altro telefono: vale 5 minuti, una volta sola.
 * Si chiude da solo quando un telefono si abbina, a Esc, toccando fuori o con "Chiudi".
 */
export async function showPairingSheet() {
  const wrap = document.getElementById("sheet");
  let timer = 0;
  let offState = () => {};
  const close = () => {
    clearInterval(timer);
    offState();
    removeEventListener("keydown", onKey);
    wrap.hidden = true;
    wrap.replaceChildren();
  };
  const onKey = (e) => e.key === "Escape" && close();
  let p;
  try {
    p = await api("/api/pairing", { method: "POST" });
  } catch {
    toast("Non riesco a creare il QR");
    return;
  }
  const before = store.state?.pairedPhones ?? 0;
  const left = h("div", { class: "note", style: { textAlign: "center" } });
  const body = h("div", { style: { display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" } });
  const draw = () => {
    const remaining = p.expiresAt - Date.now();
    if (remaining <= 0) {
      clearInterval(timer);
      body.replaceChildren(h("p", null, "Il QR è scaduto."), h("button", { class: "btn primary", onclick: () => (close(), showPairingSheet()) }, "Nuovo QR"));
      left.textContent = "";
      return;
    }
    left.textContent = `Valido ancora ${mmss(remaining)}`;
  };
  if (p.qrSvg) {
    const img = h("img", { alt: "QR code per abbinare un telefono", width: 220, height: 220, style: { background: "#fff", borderRadius: "12px", padding: "8px" } });
    // SVG generato dal nostro server: si legge come immagine, senza eseguire nulla.
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(p.qrSvg);
    body.append(img, h("div", { class: "note", style: { textAlign: "center" } }, `Oppure scrivi ${p.address} nel browser e inserisci il codice ${p.code}`));
  } else {
    body.append(h("p", null, "Nessuna rete trovata: il telefono non può collegarsi."));
  }
  wrap.replaceChildren(
    h(
      "div",
      { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": "Abbina un altro telefono" },
      h("h3", null, "Abbina un altro telefono"),
      h("p", null, "Inquadra il QR con la fotocamera del telefono. Vale 5 minuti e una volta sola."),
      body,
      left,
      h("button", { class: "btn", onclick: close }, "Chiudi"),
    ),
  );
  wrap.onclick = (e) => e.target === wrap && close();
  wrap.hidden = false;
  wrap.querySelector("button")?.focus();
  addEventListener("keydown", onKey);
  draw();
  timer = setInterval(draw, 1000);
  offState = on("state", (s) => {
    if ((s.pairedPhones ?? 0) > before) {
      close();
      toast("Telefono abbinato");
    }
  });
}
