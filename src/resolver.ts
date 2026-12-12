import { setMaxListeners } from "node:events";
import type { Site } from "./sites.js";
import { Semaphore } from "./net-safe.js";
import { discover, type DiscoveryDeps } from "./discovery.js";
import { orderTlds } from "./tlds.js";

export const TOTAL_MS = 10_000;
export const HTTP_PARALLEL = 20;
export const CACHE_MS = 10 * 60 * 1000;

export interface PageResult {
  status: number;
  finalUrl: string;
  text: string;
}

export interface ResolverDeps {
  fetchPage(url: string, signal?: AbortSignal): Promise<PageResult | null>;
  discovery(page: (host: string) => Promise<boolean>): DiscoveryDeps;
  webSearch(query: string, signal?: AbortSignal): Promise<string[]>;
  tlds(): string[];
}

export type Source = "lastGood" | "history" | "fallback" | "reference" | "discovery" | "search" | "static";
export interface Resolved {
  url: string;
  source: Source;
  /** L'indirizzo è diverso dall'ultimo valido. */
  changed: boolean;
}

/** Risolve con null appena il segnale scatta, anche se l'operazione sotto non si ferma. */
function abortable<T>(p: Promise<T | null>, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    const end = (v: T | null) => {
      signal.removeEventListener("abort", onAbort);
      resolve(v);
    };
    p.then(end, () => end(null));
  });
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return "";
  }
};
const stripWww = (h: string) => h.replace(/^www\./, "");
const tldOf = (h: string) => h.slice(h.lastIndexOf(".") + 1);

/** Nome base per la scoperta: la prima etichetta del dominio attuale (altrimenti il nome del sito). */
export function baseName(site: Pick<Site, "name" | "url" | "lastGoodUrl">): string {
  const h = stripWww(hostOf(site.lastGoodUrl ?? site.url));
  const label = h.split(".")[0] ?? "";
  return (label || site.name).toLowerCase().replace(/[^a-z0-9-]/g, "");
}

/** Espressione dei domini ammessi. Se manca: nome base + qualunque estensione. */
export function patternOf(site: Site): RegExp {
  const src = site.domainPattern?.trim() || `${esc(baseName(site))}\\.[a-z0-9-]{2,}`;
  try {
    return new RegExp(`^(?:www\\.)?(?:${src})$`, "i");
  } catch {
    return new RegExp(`^(?:www\\.)?${esc(baseName(site))}\\.[a-z0-9-]{2,}$`, "i");
  }
}

/** La firma: una o più parole (separate da virgola o a capo); basta che ne compaia una. */
export function signatureMatches(signature: string | undefined, html: string): boolean {
  const words = (signature ?? "").split(/[,\n]/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (words.length === 0) return false;
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const text = (title + " " + html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).toLowerCase();
  return words.some((w) => text.includes(w));
}

export async function resolveSite(site: Site, deps: ResolverDeps, opts: { signal?: AbortSignal; totalMs?: number } = {}): Promise<Resolved | null> {
  if (!site.dynamic) return { url: site.url, source: "static", changed: false };
  // Tetto totale (10 s dal clic) e annullo dal telefono. Timer normale, non unref: lo ripuliamo noi.
  const ctl = new AbortController();
  setMaxListeners(200, ctl.signal);
  const timer = setTimeout(() => ctl.abort(), opts.totalMs ?? TOTAL_MS);
  const onAbort = () => ctl.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await resolveDynamic(site, deps, ctl.signal);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

async function resolveDynamic(site: Site, deps: ResolverDeps, signal: AbortSignal): Promise<Resolved | null> {
  const current = site.lastGoodUrl ?? site.url;
  const pattern = patternOf(site);
  const http = new Semaphore(HTTP_PARALLEL);

  /** Verifica un indirizzo: pagina raggiungibile, dominio finale ammesso, firma presente. */
  const verify = async (url: string): Promise<string | null> => {
    if (signal.aborted) return null;
    const host = hostOf(url);
    if (!host || !pattern.test(host)) return null;
    const page = await http.run(() => abortable(deps.fetchPage(url, signal).catch(() => null), signal));
    if (!page || page.status >= 400) return null;
    const finalHost = hostOf(page.finalUrl);
    if (!pattern.test(finalHost)) return null;
    if (!signatureMatches(site.signature, page.text)) return null;
    // Se il sito ha cambiato dominio con un redirect vale quello nuovo.
    return stripWww(finalHost) === stripWww(host) ? url : new URL(page.finalUrl).origin;
  };
  const firstOf = async (urls: string[]): Promise<string | null> => {
    const uniq = [...new Set(urls)];
    const results = await Promise.all(uniq.map(verify));
    return results.find((r): r is string => !!r) ?? null;
  };
  const done = (url: string, source: Source): Resolved => ({ url, source, changed: stripWww(hostOf(url)) !== stripWww(hostOf(current)) });

  // 1. ultimo indirizzo valido
  let r = await verify(current);
  if (r) return done(r, "lastGood");

  // 2. storico: più successi prima, a parità il più recente
  const hist = [...(site.history ?? [])].sort((a, b) => b.successes - a.successes || b.lastSuccessAt.localeCompare(a.lastSuccessAt)).map((h) => h.url).filter((u) => u !== current);
  if (hist.length) {
    r = await firstOf(hist);
    if (r) return done(r, "history");
  }

  // 3. indirizzi di riserva
  if (site.fallbackUrls?.length) {
    r = await firstOf(site.fallbackUrls);
    if (r) return done(r, "fallback");
  }

  // 4. pagine di riferimento
  if (site.referencePages?.length) {
    const found: string[] = [];
    await Promise.all(
      site.referencePages.map(async (ref) => {
        const p = await abortable(deps.fetchPage(ref, signal).catch(() => null), signal);
        if (!p) return;
        for (const m of p.text.matchAll(/https?:\/\/[^\s"'<>\\)]+/g)) if (pattern.test(hostOf(m[0]))) found.push(new URL(m[0]).origin);
      }),
    );
    if (found.length) {
      r = await firstOf(found);
      if (r) return done(r, "reference");
    }
  }

  // 5a. scoperta con tutte le estensioni IANA
  const histTlds = (site.history ?? []).map((h) => tldOf(hostOf(h.url)));
  const base = baseName(site);
  const pageOk = async (host: string) => !!(await verify(`https://${host}`));
  const hosts = await discover(deps.discovery(pageOk), {
    base,
    tlds: orderTlds(deps.tlds(), histTlds),
    matches: (h) => pattern.test(h),
    signal,
  });
  if (hosts[0]) return done(`https://${hosts[0]}`, "discovery");

  // 5b. ricerca web (fragile: fallisce in silenzio)
  const searched = await deps.webSearch(site.name, signal).catch(() => []);
  const cands = searched.filter((h) => pattern.test(h)).map((h) => `https://${h}`);
  if (cands.length) {
    r = await firstOf(cands);
    if (r) return done(r, "search");
  }
  return null;
}

/** Cache di 10 minuti per non rifare la ricerca a ogni clic. */
export class ResolveCache {
  private m = new Map<string, { url: string; at: number }>();
  get(id: string, now = Date.now()): string | undefined {
    const e = this.m.get(id);
    return e && now - e.at < CACHE_MS ? e.url : undefined;
  }
  set(id: string, url: string, now = Date.now()): void {
    this.m.set(id, { url, at: now });
  }
  delete(id: string): void {
    this.m.delete(id);
  }
}
