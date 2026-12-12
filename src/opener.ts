import { navigate } from "./chrome.js";
import { realDiscoveryDeps } from "./discovery.js";
import { safeFetch } from "./net-safe.js";
import { ResolveCache, resolveDetailed, summarizeSteps, type Outcome, type ResolverDeps } from "./resolver.js";
import type { Site, SiteStore } from "./sites.js";
import type { TldStore } from "./tlds.js";
import { webSearch } from "./websearch.js";

export function realResolverDeps(tlds: TldStore): ResolverDeps {
  const fetchPage: ResolverDeps["fetchPage"] = async (url, signal) => {
    const r = await safeFetch(url, { signal, timeoutMs: 6000, maxBytes: 512 * 1024 });
    return { status: r.status, finalUrl: r.finalUrl, text: r.body.toString("utf8") };
  };
  return {
    fetchPage,
    discovery: (page) => realDiscoveryDeps(page),
    webSearch,
    tlds: () => tlds.all(),
  };
}

export interface OpenHooks {
  notice(message: string): void;
}

/** Apre un sito sulla TV: risolve l'indirizzo se è a dominio dinamico. */
export class Opener {
  private cache = new ResolveCache();
  private ctl: AbortController | null = null;
  /** Ultimo sito aperto dalla home (serve alle frecce e allo zoom); null sulla home. */
  private currentId: string | null = null;

  constructor(
    private readonly store: SiteStore,
    private readonly deps: ResolverDeps,
    private readonly hooks: OpenHooks,
    private readonly go: (url: string) => Promise<unknown> = navigate,
  ) {}

  current(): Site | undefined {
    return this.currentId ? this.store.get(this.currentId) : undefined;
  }

  /** La scheda è tornata alla home della TV. */
  leaveSite(): void {
    this.currentId = null;
  }

  /** Annulla una ricerca in corso (Indietro o Home dal telefono). */
  cancel(): void {
    this.ctl?.abort();
    this.ctl = null;
  }

  /** ok=false: nessun indirizzo trovato; `detail` dice cosa è stato provato. */
  async open(site: Site): Promise<{ ok: boolean; detail?: string }> {
    this.cancel();
    if (!site.dynamic) {
      await this.go(site.url);
      this.currentId = site.id;
      return { ok: true };
    }
    const cached = this.cache.get(site.id);
    if (cached) {
      await this.go(cached);
      this.currentId = site.id;
      return { ok: true };
    }
    const o = await this.resolve(site);
    if (!o.resolved) return { ok: false, detail: summarizeSteps(o.steps) || undefined };
    await this.go(o.resolved.url);
    this.currentId = site.id;
    return { ok: true };
  }

  /** "Cerca ora": risolve senza aprire. */
  async resolve(site: Site, announce = true): Promise<Outcome> {
    const ctl = new AbortController();
    this.ctl = ctl;
    if (announce) this.hooks.notice("Cerco l'indirizzo giusto…");
    try {
      const o = await resolveDetailed(site, this.deps, { signal: ctl.signal });
      const r = o.resolved;
      if (ctl.signal.aborted) return { resolved: null, steps: o.steps };
      if (!r) {
        this.hooks.notice(`Non trovo l'indirizzo di ${site.name}`);
        return o;
      }
      await this.store.recordSuccess(site.id, r.url);
      this.cache.set(site.id, r.url);
      if (r.changed) this.hooks.notice(`Indirizzo aggiornato: ${new URL(r.url).hostname.replace(/^www\./, "")}`);
      return o;
    } finally {
      if (this.ctl === ctl) this.ctl = null;
    }
  }

  forget(id: string): void {
    this.cache.delete(id);
  }
}
