// Foto di sfondo: ridimensionata e ricodificata nel browser (niente metadati), con la luminanza per il contrasto.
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
