import { h, toast } from "../js/dom.js";
import { back } from "../js/router.js";
import { api, send, store } from "../js/net.js";

const TINTS = [
  ["#0B0B0D", "Nero"],
  ["#14161B", "Grafite"],
  ["#101A2B", "Notte blu"],
  ["#1A1226", "Viola scuro"],
  ["#0F1F1A", "Verde scuro"],
  ["#241513", "Bordeaux"],
];

/** Luminanza relativa (WCAG) di un pixel sRGB 0-255. */
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lumOf = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/**
 * Foto dell'iPhone → JPEG ridimensionato e ricodificato dal canvas: i metadati (posizione, data,
 * modello) non passano mai. Misura anche la luminanza delle zone più chiare (95° percentile).
 */
export async function preparePhoto(file) {
  const bmp = await loadBitmap(file);
  const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const hgt = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = hgt;
  c.getContext("2d").drawImage(bmp, 0, 0, w, hgt);
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
  const s = document.createElement("canvas");
  s.width = 64;
  s.height = Math.max(1, Math.round((64 * hgt) / w));
  const sc = s.getContext("2d");
  sc.drawImage(c, 0, 0, s.width, s.height);
  const px = sc.getImageData(0, 0, s.width, s.height).data;
  const ls = [];
  for (let i = 0; i < px.length; i += 4) ls.push(lumOf(px[i], px[i + 1], px[i + 2]));
  ls.sort((a, b) => a - b);
  return { blob, lum: ls[Math.floor(ls.length * 0.95)] ?? 0.5 };
}

async function loadBitmap(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* si prova con <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

export function backgroundScreen() {
  let bg = { ...(store.state?.background ?? { kind: "solid", color: "#0B0B0D", blur: 12, dim: 45, minDim: 0, tooBright: false }) };
  let photoUrl = null; // anteprima locale, non passa dalla rete

  const prev = h("div", { class: "bgprev" });
  const tintsEl = h("div", { class: "tints" });
  const blurV = h("span", null);
  const dimV = h("span", null);
  const note = h("div", { class: "note" });
  const blur = h("input", { type: "range", min: 0, max: 40, step: 1, "aria-label": "Sfocatura" });
  const dim = h("input", { type: "range", min: 0, max: 80, step: 1, "aria-label": "Oscuramento" });
  const file = h("input", { type: "file", accept: "image/*", hidden: true });

  const draw = () => {
    const photo = bg.kind === "photo";
    const tiles = h("div", { class: "tiles" }, ...["#14316F", "#4A1621", "#0B3F4A", "#2E3440", ""].map((c) => h("i", { class: c ? "" : "add", style: { background: c } })));
    const layers = [];
    if (photo && photoUrl) layers.push(h("div", { class: "layer", style: { backgroundImage: `url("${photoUrl}")`, filter: `blur(${bg.blur / 6}px)` } }));
    layers.push(h("div", { class: "dim", style: { opacity: photo ? bg.dim / 100 : 0 } }));
    prev.replaceChildren(...layers, h("div", { class: "t1" }, "Salotto"), tiles, h("div", { class: "t2" }, "Così appare la home sulla TV"));
    prev.style.background = photo ? "#000" : bg.color;
    tintsEl.replaceChildren(
      ...TINTS.map(([c, n]) => h("button", { class: "tint" + (!photo && bg.color === c ? " sel" : ""), style: { background: c }, "aria-label": n, onclick: () => pickTint(c) })),
    );
    blur.value = bg.blur;
    dim.min = photo ? bg.minDim : 0;
    dim.value = Math.max(bg.dim, photo ? bg.minDim : 0);
    blur.disabled = dim.disabled = !photo;
    blurV.textContent = `${bg.blur} px`;
    dimV.textContent = `${dim.value}%`;
    note.textContent = !photo
      ? "L'oscuramento minimo si adatta alla foto, così titoli e nomi restano leggibili."
      : bg.tooBright
        ? "Questa foto è molto chiara: anche con il massimo oscuramento il testo potrebbe leggersi male. Meglio una foto più scura."
        : bg.minDim > 0
          ? `Questa foto richiede almeno il ${bg.minDim}% di oscuramento per un buon contrasto.`
          : "Il contrasto con il testo è buono.";
  };

  let t = 0;
  const preview = () => send({ type: "bg-preview", background: bg });
  const persist = async () => {
    try {
      const s = await api("/api/settings", { method: "PUT", json: { background: bg } });
      bg = { ...s.background };
    } catch {
      toast("Non sono riuscito a salvare lo sfondo");
    }
    draw();
  };
  const pickTint = (c) => {
    bg = { ...bg, kind: "solid", color: c };
    draw();
    preview();
    persist();
  };
  blur.addEventListener("input", () => {
    bg.blur = Number(blur.value);
    blurV.textContent = `${bg.blur} px`;
    clearTimeout(t);
    t = setTimeout(preview, 40);
    draw2();
  });
  dim.addEventListener("input", () => {
    bg.dim = Math.max(Number(dim.value), bg.minDim);
    dimV.textContent = `${bg.dim}%`;
    clearTimeout(t);
    t = setTimeout(preview, 40);
    draw2();
  });
  blur.addEventListener("change", persist);
  dim.addEventListener("change", persist);
  // Durante il trascinamento si aggiorna solo l'anteprima, senza ricostruire i cursori.
  const draw2 = () => {
    const l = prev.querySelector(".layer");
    if (l) l.style.filter = `blur(${bg.blur / 6}px)`;
    const d = prev.querySelector(".dim");
    if (d) d.style.opacity = bg.kind === "photo" ? bg.dim / 100 : 0;
  };

  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    toast("Preparo la foto…", 4000);
    try {
      const { blob, lum } = await preparePhoto(f);
      if (!blob) throw new Error("conversione non riuscita");
      photoUrl = URL.createObjectURL(blob);
      const res = await api(`/api/background/photo?lum=${lum.toFixed(4)}`, { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg" } });
      bg = { ...bg, kind: "photo", minDim: res.minDim, tooBright: res.tooBright, dim: Math.max(bg.dim, res.minDim) };
      draw();
      preview();
      if (bg.dim !== (store.state?.background?.dim ?? 0)) persist();
      toast("Foto impostata", 1500);
    } catch (e) {
      toast(`Foto non riuscita: ${e.message}`, 3500);
    }
  });

  // Se c'è già una foto salvata, la si legge per l'anteprima.
  if (bg.kind === "photo") {
    api("/api/background/photo", { raw: true })
      .then((r) => r.blob())
      .then((b) => {
        photoUrl = URL.createObjectURL(b);
        draw();
      })
      .catch(() => {});
  }
  draw();

  const el = h(
    "div",
    { class: "screen" },
    h("div", { class: "head" }, h("button", { class: "link l", onclick: () => back() }, "Indietro"), h("div", { class: "title" }, "Sfondo"), h("button", { class: "link r", onclick: () => back() }, "Fine")),
    h(
      "div",
      { class: "scroll" },
      h("div", { style: { marginTop: "16px", fontSize: "13px", color: "var(--text-2)" } }, "Anteprima sulla TV"),
      prev,
      h("div", { class: "section" }, "Tinte"),
      tintsEl,
      h("button", { class: "cta sq", style: { width: "100%", marginTop: "20px" }, onclick: () => file.click() }, "Scegli una foto"),
      file,
      h("div", { class: "slider" }, h("div", { class: "top" }, h("span", null, "Sfocatura"), blurV), blur),
      h("div", { class: "slider" }, h("div", { class: "top" }, h("span", null, "Oscuramento"), dimV), dim),
      note,
    ),
  );
  return {
    el,
    destroy() {
      send({ type: "bg-preview-end" });
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    },
  };
}
