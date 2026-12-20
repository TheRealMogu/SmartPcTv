import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import type { Context } from "../context.js";
import { fetchIcon, iconPathFor, removeIcon } from "../icons.js";
import { summarizeSteps } from "../resolver.js";
import { normalizeUrl, type Site } from "../sites.js";
import { ZOOMS, zoomKey } from "../zoomlevels.js";

/** Dominio a cui si riferisce lo zoom del sito: quello trovato per ultimo o quello scritto. */
const siteZoomKey = (s: Site) => zoomKey(s.lastGoodUrl ?? s.url);

type Body = Record<string, unknown>;

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
const urlList = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.map(normalizeUrl).filter((u): u is string => !!u).slice(0, 20) : undefined;

/** Campi modificabili di un sito, controllati. Ritorna un messaggio d'errore o il pezzo da salvare. */
function parseSite(b: Body, partial: boolean): { error: string } | { patch: Partial<Site> } {
  const patch: Partial<Site> = {};
  if (b.name !== undefined || !partial) {
    const name = str(b.name, 40);
    if (!name) return { error: "Serve un nome" };
    patch.name = name;
  }
  if (b.url !== undefined || !partial) {
    const url = normalizeUrl(b.url);
    if (!url) return { error: "Indirizzo non valido" };
    patch.url = url;
  }
  if (b.dynamic !== undefined) patch.dynamic = b.dynamic === true;
  if (b.useSiteNav !== undefined) patch.useSiteNav = b.useSiteNav === true ? true : undefined;
  // Lo zoom non sta nella scheda: vale per il dominio del sito (vedi la rotta PUT).
  if (b.zoom !== undefined && (typeof b.zoom !== "number" || !(ZOOMS as readonly number[]).includes(b.zoom))) return { error: "Zoom non valido" };
  if (b.domainPattern !== undefined) {
    const p = str(b.domainPattern, 200) ?? "";
    try {
      new RegExp(p);
    } catch {
      return { error: "L'espressione dei domini non è valida" };
    }
    patch.domainPattern = p || undefined;
  }
  if (b.signature !== undefined) patch.signature = str(b.signature, 200) || undefined;
  const fb = urlList(b.fallbackUrls);
  if (b.fallbackUrls !== undefined) patch.fallbackUrls = fb?.length ? fb : undefined;
  const rp = urlList(b.referencePages);
  if (b.referencePages !== undefined) patch.referencePages = rp?.length ? rp : undefined;
  if ((patch.dynamic ?? undefined) === true && !(patch.signature ?? b.signature) && !partial) return { error: "Un sito a dominio dinamico ha bisogno di una firma" };
  return { patch };
}

export function registerSiteRoutes(app: FastifyInstance, ctx: Context): void {
  const { store } = ctx;
  const changed = () => ctx.pushState();

  const detail = (s: Site) => ({
    id: s.id,
    name: s.name,
    url: s.url,
    iconUrl: store.views().find((v) => v.id === s.id)?.iconUrl ?? null,
    dynamic: !!s.dynamic,
    useSiteNav: !!s.useSiteNav,
    zoom: ctx.settings.zoomFor(siteZoomKey(s)),
    domainPattern: s.domainPattern ?? "",
    signature: s.signature ?? "",
    fallbackUrls: s.fallbackUrls ?? [],
    referencePages: s.referencePages ?? [],
    lastGoodUrl: s.lastGoodUrl ?? null,
    lastResolvedAt: s.lastResolvedAt ?? null,
    history: s.history ?? [],
  });

  /** Cerca l'icona in secondo plano: la lista si aggiorna da sola quando arriva. */
  const loadIcon = (s: Site) => {
    void (async () => {
      const name = await fetchIcon(s.url, s.id);
      const cur = store.get(s.id);
      if (!cur) return removeIcon(name);
      if (name && name !== cur.iconPath) await removeIcon(cur.iconPath);
      await store.update(s.id, { iconPath: name });
      changed();
    })().catch(() => {});
  };

  // L'icona è pubblica (non contiene nulla di riservato) perché <img> non può mandare il codice.
  app.get<{ Params: { id: string } }>("/api/icon/:id", async (req, reply) => {
    const s = store.get(req.params.id);
    const f = s?.iconPath ? iconPathFor(s.iconPath, ctx.iconDir) : null;
    if (!f) return reply.code(404).send();
    reply.header("Content-Type", f.mime).header("X-Content-Type-Options", "nosniff").header("Cache-Control", "public, max-age=31536000, immutable");
    return reply.send(await readFile(f.path));
  });

  app.get("/api/sites", async () => store.views());
  app.get<{ Params: { id: string } }>("/api/sites/:id", async (req, reply) => {
    const s = store.get(req.params.id);
    return s ? detail(s) : reply.code(404).send({ ok: false, error: "Sito non trovato" });
  });

  app.post("/api/sites", async (req, reply) => {
    const b = (req.body ?? {}) as Body;
    const parsed = parseSite(b, false);
    if ("error" in parsed) return reply.code(400).send({ ok: false, error: parsed.error });
    const p = parsed.patch as Pick<Site, "name" | "url"> & Partial<Site>;
    if (p.dynamic && !p.signature) return reply.code(400).send({ ok: false, error: "Un sito a dominio dinamico ha bisogno di una firma" });
    const s = await store.add(p);
    const key = siteZoomKey(s);
    if (typeof b.zoom === "number" && key) await ctx.settings.setSiteZoom(key, b.zoom);
    loadIcon(s);
    changed();
    return reply.code(201).send(detail(s));
  });

  app.put<{ Params: { id: string } }>("/api/sites/:id", async (req, reply) => {
    const cur = store.get(req.params.id);
    if (!cur) return reply.code(404).send({ ok: false, error: "Sito non trovato" });
    const b = (req.body ?? {}) as Body;
    const parsed = parseSite(b, true);
    if ("error" in parsed) return reply.code(400).send({ ok: false, error: parsed.error });
    const next = { ...cur, ...parsed.patch };
    if (next.dynamic && !next.signature) return reply.code(400).send({ ok: false, error: "Un sito a dominio dinamico ha bisogno di una firma" });
    const urlChanged = parsed.patch.url !== undefined && parsed.patch.url !== cur.url;
    if (urlChanged) Object.assign(parsed.patch, { lastGoodUrl: undefined });
    const s = (await store.update(cur.id, parsed.patch))!;
    const key = siteZoomKey(s);
    if (typeof b.zoom === "number" && key) {
      await ctx.settings.setSiteZoom(key, b.zoom);
      if (ctx.currentSite()?.id === s.id) await ctx.refreshZoom();
    }
    ctx.forget(cur.id);
    if (urlChanged) loadIcon(s);
    changed();
    return detail(s);
  });

  app.delete<{ Params: { id: string } }>("/api/sites/:id", async (req, reply) => {
    const s = await store.remove(req.params.id);
    if (!s) return reply.code(404).send({ ok: false, error: "Sito non trovato" });
    await removeIcon(s.iconPath, ctx.iconDir);
    ctx.forget(s.id);
    changed();
    return { ok: true };
  });

  app.put("/api/sites-order", async (req, reply) => {
    const ids = (req.body as Body | undefined)?.ids;
    if (!Array.isArray(ids) || !ids.every((i) => typeof i === "string")) return reply.code(400).send({ ok: false, error: "Elenco non valido" });
    await store.reorder(ids as string[]);
    changed();
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/sites/:id/refresh-icon", async (req, reply) => {
    const s = store.get(req.params.id);
    if (!s) return reply.code(404).send({ ok: false, error: "Sito non trovato" });
    loadIcon(s);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/sites/:id/resolve", async (req, reply) => {
    const s = store.get(req.params.id);
    if (!s) return reply.code(404).send({ ok: false, error: "Sito non trovato" });
    ctx.forget(s.id);
    const { resolved: r, steps } = await ctx.resolve(s);
    changed();
    return r
      ? { ok: true, url: r.url, changed: r.changed, source: r.source, steps }
      : { ok: false, error: "Nessun indirizzo valido trovato", detail: summarizeSteps(steps), steps };
  });

  app.delete<{ Params: { id: string } }>("/api/sites/:id/history", async (req, reply) => {
    if (!store.get(req.params.id)) return reply.code(404).send({ ok: false, error: "Sito non trovato" });
    await store.clearHistory(req.params.id);
    return { ok: true };
  });
}
