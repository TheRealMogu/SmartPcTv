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

export type Source = "lastGood" | "entered" | "history" | "fallback" | "reference" | "discovery" | "search" | "static";
export interface Resolved {
  url: string;
  source: Source;
  /** L'indirizzo è diverso dall'ultimo valido. */
  changed: boolean;
}

/** Esito di un passaggio della ricerca, per dire all'utente cosa è stato provato. */
export interface Step {
  id: Exclude<Source, "static">;
  label: string;
  /** ok = trovato; ko = provato senza esito; skip = niente da provare (elenco vuoto, firma mancante). */
  state: "ok" | "ko" | "skip";
  detail?: string;
}

export interface Outcome {
  resolved: Resolved | null;
  steps: Step[];
}

export const STEP_LABELS: Record<Step["id"], string> = {
  lastGood: "Ultimo indirizzo valido",
  entered: "Indirizzo inserito",
  history: "Storico",
  fallback: "Indirizzi di riserva",
  reference: "Pagine di riferimento",
  discovery: "Ricerca sulle estensioni",
  search: "Ricerca sul web",
};

/** "Provato: Ultimo indirizzo valido ko, Pagine di riferimento ko, …" (i passaggi saltati non compaiono). */
export function summarizeSteps(steps: Step[]): string {
  const tried = steps.filter((s) => s.state !== "skip");
  if (tried.length === 0) return "";
  return `Provato: ${tried.map((s) => `${s.label} ${s.state}`).join(", ")}`;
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

/** Nome base + estensione, anche a due livelli (co.uk, com.br…). */
const defaultPattern = (site: Site) => `${esc(baseName(site))}\\.(?:(?:co|com|org|net|gov|edu|ac)\\.)?[a-z0-9-]{2,}`;

/** Espressione dei domini ammessi. Se manca: nome base + qualunque estensione. */
export function patternOf(site: Site): RegExp {
  const src = site.domainPattern?.trim() || defaultPattern(site);
  try {
    return new RegExp(`^(?:www\\.)?(?:${src})$`, "i");
  } catch {
    return new RegExp(`^(?:www\\.)?(?:${defaultPattern(site)})$`, "i");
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

/** Il primo controllo (indirizzo già noto) ha un tempo suo: non lo mangia il tetto della ricerca. */
export const FIRST_MS = 8_000;

export interface ResolveOpts {
  signal?: AbortSignal;
  /** Tetto della ricerca dopo il primo controllo. */
  totalMs?: number;
  /** Tetto del primo controllo (indirizzo già noto). */
  firstMs?: number;
}

export async function resolveSite(site: Site, deps: ResolverDeps, opts: ResolveOpts = {}): Promise<Resolved | null> {
  return (await resolveDetailed(site, deps, opts)).resolved;
}

/** Come resolveSite, ma racconta anche com'è andato ogni passaggio. */
export async function resolveDetailed(site: Site, deps: ResolverDeps, opts: ResolveOpts = {}): Promise<Outcome> {
  if (!site.dynamic) return { resolved: { url: site.url, source: "static", changed: false }, steps: [] };
  const steps: Step[] = [];
  const resolved = await resolveDynamic(site, deps, opts, steps);
  return { resolved, steps };
}

const REASONS = { unreachable: "non risponde", server: "errore del server", domain: "dominio non ammesso", signature: "firma assente" } as const;
type Reason = (typeof REASONS)[keyof typeof REASONS];

async function resolveDynamic(site: Site, deps: ResolverDeps, opts: ResolveOpts, steps: Step[]): Promise<Resolved | null> {
  const current = site.lastGoodUrl ?? site.url;
  const pattern = patternOf(site);
  const http = new Semaphore(HTTP_PARALLEL);
  const hasSignature = (site.signature ?? "").split(/[,\n]/).some((w) => w.trim());
  const reasons = new Map<string, Reason>();

  const record = (id: Step["id"], state: Step["state"], detail?: string) => steps.push({ id, label: STEP_LABELS[id], state, ...(detail ? { detail } : {}) });
  const why = (urls: string[]): string | undefined => {
    const r = urls.map((u) => reasons.get(u)).find(Boolean);
    return r;
  };

  /**
   * Verifica un indirizzo. Con trust=true (l'utente l'ha scritto lui, o ha già funzionato) basta che
   * il sito risponda: niente firma né schema, un 403 da robot non lo scarta. Altrimenti si
   * applicano schema del dominio e firma, perché l'indirizzo viene da una ricerca.
   */
  const verify = async (signal: AbortSignal, url: string, trust: boolean): Promise<string | null> => {
    if (signal.aborted) return null;
    const host = hostOf(url);
    if (!host) return null;
    if (!trust && !pattern.test(host)) {
      reasons.set(url, REASONS.domain);
      return null;
    }
    const page = await http.run(() => abortable(deps.fetchPage(url, signal).catch(() => null), signal));
    if (!page) {
      reasons.set(url, REASONS.unreachable);
      return null;
    }
    if (page.status >= (trust ? 500 : 400)) {
      reasons.set(url, REASONS.server);
      return null;
    }
    const finalHost = hostOf(page.finalUrl);
    const same = stripWww(finalHost) === stripWww(host);
    if (!trust) {
      if (!pattern.test(finalHost)) {
        reasons.set(url, REASONS.domain);
        return null;
      }
      if (hasSignature && !signatureMatches(site.signature, page.text)) {
        reasons.set(url, REASONS.signature);
        return null;
      }
      return same ? url : new URL(page.finalUrl).origin;
    }
    // Indirizzo di fiducia: se il sito si è spostato su un dominio ammesso, vale il nuovo.
    return !same && finalHost && pattern.test(finalHost) ? new URL(page.finalUrl).origin : url;
  };
  const firstOf = async (signal: AbortSignal, urls: string[], trust: boolean): Promise<string | null> => {
    const uniq = [...new Set(urls)];
    const results = await Promise.all(uniq.map((u) => verify(signal, u, trust)));
    return results.find((r): r is string => !!r) ?? null;
  };
  const done = (url: string, source: Source): Resolved => ({ url, source, changed: stripWww(hostOf(url)) !== stripWww(hostOf(current)) });

  // 1. L'indirizzo che l'utente ha scritto o che ha già funzionato: se risponde ci si fida e basta.
  const first = new AbortController();
  setMaxListeners(200, first.signal);
  const firstTimer = setTimeout(() => first.abort(), opts.firstMs ?? FIRST_MS);
  const onUser = () => first.abort();
  opts.signal?.addEventListener("abort", onUser, { once: true });
  try {
    let r = await verify(first.signal, current, true);
    if (r) {
      record("lastGood", "ok");
      return done(r, "lastGood");
    }
    record("lastGood", "ko", reasons.get(current));
    if (site.lastGoodUrl && site.lastGoodUrl !== site.url) {
      r = await verify(first.signal, site.url, true);
      if (r) {
        record("entered", "ok");
        return done(r, "entered");
      }
      record("entered", "ko", reasons.get(site.url));
    }
  } finally {
    clearTimeout(firstTimer);
    opts.signal?.removeEventListener("abort", onUser);
  }
  if (opts.signal?.aborted) return null;

  // Il resto della ricerca ha il tetto totale (10 s) e si annulla dal telefono.
  const ctl = new AbortController();
  setMaxListeners(200, ctl.signal);
  const timer = setTimeout(() => ctl.abort(), opts.totalMs ?? TOTAL_MS);
  const onAbort = () => ctl.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  const signal = ctl.signal;
  try {
    let r: string | null;

    // 2. storico: più successi prima, a parità il più recente
    const hist = [...(site.history ?? [])].sort((a, b) => b.successes - a.successes || b.lastSuccessAt.localeCompare(a.lastSuccessAt)).map((h) => h.url).filter((u) => u !== current && u !== site.url);
    if (hist.length) {
      r = await firstOf(signal, hist, true);
      if (r) {
        record("history", "ok");
        return done(r, "history");
      }
      record("history", "ko", why(hist));
    } else record("history", "skip");

    // 3. indirizzi di riserva (scritti dall'utente: stessa fiducia dell'indirizzo principale)
    if (site.fallbackUrls?.length) {
      r = await firstOf(signal, site.fallbackUrls, true);
      if (r) {
        record("fallback", "ok");
        return done(r, "fallback");
      }
      record("fallback", "ko", why(site.fallbackUrls));
    } else record("fallback", "skip");

    // 4. pagine di riferimento
    if (site.referencePages?.length) {
      const found: string[] = [];
      let read = 0;
      await Promise.all(
        site.referencePages.map(async (ref) => {
          const p = await abortable(deps.fetchPage(ref, signal).catch(() => null), signal);
          if (!p) return;
          read++;
          for (const m of p.text.matchAll(/https?:\/\/[^\s"'<>\\)]+/g)) if (pattern.test(hostOf(m[0]))) found.push(new URL(m[0]).origin);
        }),
      );
      r = found.length ? await firstOf(signal, found, false) : null;
      if (r) {
        record("reference", "ok");
        return done(r, "reference");
      }
      record("reference", "ko", read === 0 ? REASONS.unreachable : found.length ? why(found) : "nessun indirizzo nella pagina");
    } else record("reference", "skip");

    // 5a. scoperta con tutte le estensioni IANA. Senza firma non si apre un sito qualunque: serve.
    if (!hasSignature) {
      record("discovery", "skip", "serve una firma");
      record("search", "skip", "serve una firma");
      return null;
    }
    const histTlds = (site.history ?? []).map((h) => tldOf(hostOf(h.url)));
    const base = baseName(site);
    const pageOk = async (host: string) => !!(await verify(signal, `https://${host}`, false));
    const hosts = await discover(deps.discovery(pageOk), {
      base,
      tlds: orderTlds(deps.tlds(), histTlds),
      matches: (h) => pattern.test(h),
      signal,
    });
    if (hosts[0]) {
      record("discovery", "ok");
      return done(`https://${hosts[0]}`, "discovery");
    }
    record("discovery", "ko", signal.aborted ? "tempo scaduto" : undefined);

    // 5b. ricerca web (fragile: fallisce in silenzio)
    const searched = await deps.webSearch(site.name, signal).catch(() => []);
    const cands = searched.filter((h) => pattern.test(h)).map((h) => `https://${h}`);
    r = cands.length ? await firstOf(signal, cands, false) : null;
    if (r) {
      record("search", "ok");
      return done(r, "search");
    }
    record("search", "ko", cands.length ? why(cands) : "nessun risultato");
    return null;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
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
