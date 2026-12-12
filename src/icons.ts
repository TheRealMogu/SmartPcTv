import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CONFIG_DIR } from "./config.js";
import { safeFetch, type Fetched } from "./net-safe.js";

export const ICON_DIR = join(CONFIG_DIR, "icons");

export type FetchFn = (url: string) => Promise<Fetched>;

/** Riconosce il formato dai primi byte (non ci si fida del Content-Type). */
export function sniffImage(b: Buffer): { ext: string; mime: string } | null {
  if (b.length < 16) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", mime: "image/png" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (b.subarray(0, 4).toString() === "GIF8") return { ext: "gif", mime: "image/gif" };
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return { ext: "webp", mime: "image/webp" };
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return { ext: "ico", mime: "image/x-icon" };
  return null;
}

/** Indirizzi delle icone dichiarate nella pagina, le più grandi prima. */
export function iconLinks(html: string, base: string): string[] {
  const found: Array<{ url: string; score: number }> = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = /\brel\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || !/\bicon\b/.test(rel)) continue;
    const sizes = /\bsizes\s*=\s*["'](\d+)x\d+/i.exec(tag)?.[1];
    let score = sizes ? Number(sizes) : 16;
    if (rel.includes("apple-touch-icon")) score += 1000;
    if (/\.svg(\?|$)/i.test(href)) continue; // niente SVG: possono contenere script
    try {
      found.push({ url: new URL(href, base).toString(), score });
    } catch {
      /* href non valido */
    }
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.url);
}

/**
 * Cerca l'icona di un sito e la salva in ~/.config/salotto/icons/<id>.<ext>.
 * Ritorna il nome del file o null (si userà la sigla).
 */
export async function fetchIcon(siteUrl: string, id: string, get: FetchFn = (u) => safeFetch(u, { timeoutMs: 5000, maxBytes: 1024 * 1024 }), dir = ICON_DIR): Promise<string | null> {
  const origin = new URL(siteUrl).origin;
  const candidates: string[] = [];
  try {
    const page = await get(siteUrl);
    if (page.status < 400) candidates.push(...iconLinks(page.body.toString("utf8", 0, 200_000), page.finalUrl));
  } catch {
    /* si prova comunque con i nomi standard */
  }
  candidates.push(`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`);
  for (const url of [...new Set(candidates)].slice(0, 6)) {
    try {
      const r = await get(url);
      if (r.status !== 200 || r.body.length < 100 || r.body.length > 1024 * 1024) continue;
      const kind = sniffImage(r.body);
      if (!kind) continue;
      await mkdir(dir, { recursive: true });
      const name = `${id}.${kind.ext}`;
      const tmp = join(dir, `${name}.${process.pid}.tmp`);
      await writeFile(tmp, r.body);
      await rename(tmp, join(dir, name));
      return name;
    } catch {
      /* prossimo candidato */
    }
  }
  return null;
}

export async function removeIcon(name: string | null, dir = ICON_DIR): Promise<void> {
  if (!name || !/^[\w.-]+$/.test(name)) return;
  await unlink(join(dir, name)).catch(() => {});
}

export function iconPathFor(name: string, dir = ICON_DIR): { path: string; mime: string } | null {
  if (!/^[\w-]+\.(png|jpg|gif|webp|ico)$/.test(name)) return null;
  const ext = name.split(".").pop()!;
  const mime = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", ico: "image/x-icon" }[ext]!;
  return { path: join(dir, name), mime };
}
