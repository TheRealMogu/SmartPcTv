/**
 * Pulizia di un JPEG: toglie EXIF/XMP (posizione GPS, data, modello), IPTC e commenti.
 * Si tengono solo i segmenti che servono a mostrarlo (JFIF e profilo colore ICC).
 * Ritorna null se non è un JPEG valido o è enorme.
 */
export interface CleanJpeg {
  data: Buffer;
  width: number;
  height: number;
}

const MAX_SIDE = 8000;

export function cleanJpeg(buf: Buffer): CleanJpeg | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const out: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  let width = 0;
  let height = 0;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    let marker = buf[i + 1]!;
    while (marker === 0xff && i + 2 < buf.length) {
      i++;
      marker = buf[i + 1]!;
    }
    if (marker === 0xd9) return null; // fine immagine prima dei dati: vuoto
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) return null;
    const seg = buf.subarray(i, i + 2 + len);
    if (marker === 0xda) {
      // Inizio dei dati compressi: il resto si copia così com'è.
      if (!width || !height) return null;
      out.push(buf.subarray(i));
      break;
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      height = buf.readUInt16BE(i + 5);
      width = buf.readUInt16BE(i + 7);
      if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) return null;
    }
    const isIcc = marker === 0xe2 && seg.subarray(4, 15).toString("latin1") === "ICC_PROFILE";
    const drop = (marker >= 0xe1 && marker <= 0xef && !isIcc) || marker === 0xfe;
    if (!drop) out.push(seg);
    i += 2 + len;
  }
  if (!width) return null;
  return { data: Buffer.concat(out), width, height };
}

// ------------------------------------------------------- contrasto (WCAG)

/** Luminanza relativa del testo della TV (#F5F5F7). */
export const TEXT_LUMINANCE = 0.9113;
export const MAX_DIM = 80;

/**
 * Oscuramento minimo (in %) perché il testo chiaro abbia contrasto 4.5:1 sullo sfondo.
 * `lum` è la luminanza relativa (0-1) delle parti più chiare della foto.
 * Con oscuramento d lo sfondo diventa lum·(1−d), e serve (Lt+0.05)/(L+0.05) ≥ 4.5.
 */
export function minDimFor(lum: number): { minDim: number; tooBright: boolean } {
  const l = Math.min(1, Math.max(0, lum));
  const maxL = (TEXT_LUMINANCE + 0.05) / 4.5 - 0.05;
  if (l <= maxL) return { minDim: 0, tooBright: false };
  const need = Math.ceil((1 - maxL / l) * 100);
  return { minDim: Math.min(need, MAX_DIM), tooBright: need > MAX_DIM };
}
