import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanJpeg, minDimFor, TEXT_LUMINANCE } from "../src/jpeg.js";
import { normalizeBackground } from "../src/settings.js";

const seg = (marker: number, payload: Buffer) => Buffer.concat([Buffer.from([0xff, marker]), Buffer.from([(payload.length + 2) >> 8, (payload.length + 2) & 255]), payload]);
function jpeg(parts: Buffer[]): Buffer {
  const sof = Buffer.from([8, 0x00, 0x10, 0x00, 0x20, 1, 1, 0x11, 0]); // 32 alto x 16 largo? (h=16,w=32)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts, seg(0xc0, sof), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
}

test("cleanJpeg toglie EXIF, XMP, commenti; tiene JFIF e ICC; copia i dati", () => {
  const exif = seg(0xe1, Buffer.from("Exif\0\0GPS-LAT-45.0"));
  const comment = seg(0xfe, Buffer.from("segreto"));
  const jfif = seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0"));
  const icc = seg(0xe2, Buffer.from("ICC_PROFILE\0\x01\x01abcd"));
  const iptc = seg(0xed, Buffer.from("Photoshop 3.0\0city"));
  const out = cleanJpeg(jpeg([jfif, exif, icc, iptc, comment]))!;
  assert.ok(out);
  const s = out.data.toString("latin1");
  assert.ok(!s.includes("GPS-LAT") && !s.includes("Exif") && !s.includes("segreto") && !s.includes("Photoshop"));
  assert.ok(s.includes("JFIF") && s.includes("ICC_PROFILE"));
  assert.deepEqual([out.width, out.height], [32, 16]);
  assert.deepEqual([...out.data.subarray(-5)], [1, 2, 3, 0xff, 0xd9], "dati compressi intatti");
});

test("cleanJpeg rifiuta ciò che non è un JPEG o è enorme", () => {
  assert.equal(cleanJpeg(Buffer.from("GIF89a....")), null);
  assert.equal(cleanJpeg(Buffer.from([0xff, 0xd8])), null);
  assert.equal(cleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 1, 2])), null, "lunghezza oltre il file");
  const huge = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xc0, Buffer.from([8, 0xff, 0xff, 0xff, 0xff, 1, 1, 0x11, 0])), seg(0xda, Buffer.from([0]))]);
  assert.equal(cleanJpeg(huge), null, "oltre 8000 px");
});

test("contrasto 4.5:1: foto scura non serve oscurare, chiara sì, bianca è troppo chiara", () => {
  assert.deepEqual(minDimFor(0.05), { minDim: 0, tooBright: false });
  const mid = minDimFor(0.4);
  assert.ok(mid.minDim > 50 && !mid.tooBright);
  // verifica del rapporto: con l'oscuramento minimo il contrasto è almeno 4.5
  const L = 0.4 * (1 - mid.minDim / 100);
  assert.ok((TEXT_LUMINANCE + 0.05) / (L + 0.05) >= 4.5);
  assert.equal(minDimFor(1).tooBright, true);
  assert.equal(minDimFor(1).minDim, 80);
});

test("normalizeBackground: limiti e minimo imposto sulle foto", () => {
  const base = normalizeBackground({ kind: "photo", minDim: 60, dim: 10, blur: 99 });
  assert.equal(base.blur, 40);
  assert.equal(base.dim, 60, "l'oscuramento non scende sotto il minimo");
  assert.equal(normalizeBackground({ kind: "solid", dim: 5 }).dim, 5);
  assert.equal(normalizeBackground({ color: "rosso" }).color, "#0B0B0D");
  assert.equal(normalizeBackground({ dim: 500 }).dim, 80);
});
