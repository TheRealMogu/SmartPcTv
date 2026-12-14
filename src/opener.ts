import { navigate } from "./chrome.js";
import { realDiscoveryDeps } from "./discovery.js";
import { safeFetch } from "./net-safe.js";
import { ResolveCache, resolveDetailed, summarizeSteps, type Outcome, type ResolverDeps } from "./resolver.js";
import type { Site, SiteStore } from "./sites.js";
import type { TldStore } from "./tlds.js";
import { webSearch } from "./websearch.js";
import { applyZoom, normalizeZoom, stepZoom } from "./zoom.js";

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
  /** Numero progressivo dell'ultima apertura richiesta: un'apertura superata non cambia più nulla. */
  private seq = 0;
  /** Ultimo sito aperto dalla home (serve alle frecce e allo zoom); null sulla home. */
  private currentId: string | null = null;
  /** Le operazioni di zoom (diversi passi DevTools ciascuna) vanno una dopo l'altra: mai due insieme. */
  private zoomQueue: Promise<unknown> = Promise.resolve();
  /** Il sito aperto o il suo zoom sono cambiati (serve a evidenziare il tasto rapido e il livello). */
  onChanged: (() => void) | null = null;

  constructor(
    private readonly store: SiteStore,
    private readonly deps: ResolverDeps,
    private readonly hooks: OpenHooks,
    private readonly go: (url: string) => Promise<unknown> = navigate,
    private readonly zoom: (percent: number) => Promise<unknown> = applyZoom,
  ) {}

  /** Zoom del sito aperto (100 se nessuno). */
  currentZoom(): number {
    return normalizeZoom(this.current()?.zoom);
  }

  /** Tasti + e −: cambia lo zoom del sito aperto e lo ricorda. Ritorna il nuovo livello o null se la TV è sulla home. */
  async adjustZoom(dir: 1 | -1): Promise<number | null> {
    const site = this.current();
    if (!site) return null;
    const next = stepZoom(this.currentZoom(), dir);
    if (next !== this.currentZoom()) await this.store.update(site.id, { zoom: next === 100 ? undefined : next });
    await this.queueZoom(next);
    this.onChanged?.();
    return next;
  }

  /**
   * Mette in coda uno zoom. Se `stale` dice che nel frattempo è arrivata un'apertura più recente, uno zoom
   * non ancora partito si salta; uno già partito finisce, e quello più recente arriva dopo di lui.
   */
  private queueZoom(percent: number, stale?: () => boolean): Promise<void> {
    const run = this.zoomQueue.then(async () => {
      if (stale?.()) return;
      await this.zoom(percent);
    });
    this.zoomQueue = run.catch(() => {});
    return run;
  }

  /** Dopo aver aperto un sito: applica il suo zoom (un sito a 100 toglie quello del precedente). */
  private async opened(site: Site, stale: () => boolean): Promise<void> {
    this.currentId = site.id;
    await this.queueZoom(normalizeZoom(site.zoom), stale).catch(() => {});
    if (!stale()) this.onChanged?.();
  }

  current(): Site | undefined {
    return this.currentId ? this.store.get(this.currentId) : undefined;
  }

  /** La scheda è tornata alla home della TV. */
  leaveSite(): void {
    if (this.currentId === null) return;
    this.currentId = null;
    // La home della TV torna sempre al 100%.
    void this.queueZoom(100).catch(() => {});
    this.onChanged?.();
  }

  /** Annulla una ricerca in corso (Indietro o Home dal telefono). */
  cancel(): void {
    this.seq++;
    this.ctl?.abort();
    this.ctl = null;
  }

  /** ok=false: nessun indirizzo trovato (`superseded`: un'apertura più recente o un annullamento l'ha superata, nessun errore da mostrare). */
  async open(site: Site): Promise<{ ok: boolean; detail?: string; superseded?: boolean }> {
    this.cancel();
    const mine = this.seq;
    const stale = () => this.seq !== mine;
    const finish = async (url: string) => {
      if (stale()) return { ok: false, superseded: true };
      await this.go(url);
      if (stale()) return { ok: false, superseded: true };
      await this.opened(site, stale);
      return stale() ? { ok: false, superseded: true } : { ok: true };
    };
    if (!site.dynamic) return finish(site.url);
    const cached = this.cache.get(site.id);
    if (cached) return finish(cached);
    const o = await this.resolve(site);
    if (stale()) return { ok: false, superseded: true };
    if (!o.resolved) return { ok: false, detail: summarizeSteps(o.steps) || undefined };
    return finish(o.resolved.url);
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
