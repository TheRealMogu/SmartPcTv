import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { CONFIG_DIR } from "../config.js";
import type { Context } from "../context.js";
import { cleanJpeg, minDimFor } from "../jpeg.js";

const MAX_PHOTO = 8 * 1024 * 1024;
export const PHOTO_FILE = join(CONFIG_DIR, "background.jpg");

/** Il server decide minimo e "troppo chiara": dal telefono arrivano solo scelte dell'utente. */
export function sanitizeBackground(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const o = raw as Record<string, unknown>;
  return { kind: o.kind, color: o.color, blur: o.blur, dim: o.dim };
}

export function registerBackgroundRoutes(app: FastifyInstance, ctx: Context): void {
  app.addContentTypeParser("image/jpeg", { parseAs: "buffer", bodyLimit: MAX_PHOTO }, (_req, body, done) => done(null, body));

  /** Foto già ridimensionata e ricodificata dal telefono. Qui si controlla e si tolgono i metadati. */
  app.post<{ Querystring: { lum?: string } }>("/api/background/photo", async (req, reply) => {
    const body = req.body;
    const clean = Buffer.isBuffer(body) ? cleanJpeg(body) : null;
    if (!clean) return reply.code(400).send({ ok: false, error: "Non è un'immagine JPEG valida" });
    const lum = Number(req.query.lum);
    const { minDim, tooBright } = minDimFor(Number.isFinite(lum) ? lum : 0.5);
    await mkdir(CONFIG_DIR, { recursive: true });
    const tmp = `${PHOTO_FILE}.${process.pid}.tmp`;
    await writeFile(tmp, clean.data);
    await rename(tmp, PHOTO_FILE);
    const cur = ctx.settings.get().background;
    await ctx.settings.update({ background: { ...cur, kind: "photo", minDim, tooBright, photoVersion: cur.photoVersion + 1 } });
    ctx.pushState();
    return { ok: true, minDim, tooBright, width: clean.width, height: clean.height };
  });

  // Dietro il codice come ogni /api: la foto la vede solo la TV (loopback) e i telefoni collegati.
  app.get("/api/background/photo", async (_req, reply) => {
    try {
      const data = await readFile(PHOTO_FILE);
      return reply.header("Content-Type", "image/jpeg").header("Cache-Control", "private, max-age=31536000").header("X-Content-Type-Options", "nosniff").send(data);
    } catch {
      return reply.code(404).send();
    }
  });
}
