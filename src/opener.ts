import { currentUrl, isHomeUrl, navigate } from "./chrome.js";
import { realDiscoveryDeps } from "./discovery.js";
import { safeFetch } from "./net-safe.js";
import { ResolveCache, resolveDetailed, summarizeSteps, type Outcome, type ResolverDeps } from "./resolver.js";
import type { Site, SiteStore } from "./sites.js";
import type { TldStore } from "./tlds.js";
import { webSearch } from "./websearch.js";
import { applyZoom, stepZoom } from "./zoom.js";
import { zoomKey } from "./zoomlevels.js";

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
  /** Zoom cambiato dal telefono: il livello si mostra un momento sulla TV. */
  zoomed?(percent: number): void;
}

/** Dove si ricordano gli zoom per dominio (in Salotto: `SettingsStore`). */
export interface ZoomPrefs {
  zoomFor(key: string | null): number;
  setSiteZoom(key: string, percent: number): Promise<void>;
}

/** Solo in memoria, partenza al 100%: per le prove che non guardano lo zoom. */
export function memoryZoomPrefs(start = 100): ZoomPrefs {
  const sites = new Map<string, number>();
  return {
    zoomFor: (k) => (k && sites.has(k) ? sites.get(k)! : start),
    setSiteZoom: async (k, p) => void (p === start ? sites.delete(k) : sites.set(k, p)),
  };
}

/** Apre un sito sulla TV: risolve l'indirizzo se è a dominio dinamico. */
export class Opener {
  private cache = new ResolveCache();
  private ctl: AbortController | null = null;
  /** Numero progressivo dell'ultima apertura richiesta: un'apertura superata non cambia più nulla. */
  private seq = 0;
  /** Ultimo sito aperto dalla home (serve alle frecce e allo zoom); null sulla home. */
  private currentId: string | null = null;
  /** Dominio della pagina a cui si riferisce lo zoom applicato (null sulla home). */
  private currentKey: string | null = null;
  /** Le operazioni di zoom (diversi passi DevTools ciascuna) vanno una dopo l'altra: mai due insieme. */
  private zoomQueue: Promise<unknown> = Promise.resolve();
  /** Ultimo zoom applicato con successo (null: non si sa). */
  private applied: number | null = null;
  /** Ultima pagina vista nel browser (`pageChanged`); si azzera quando parte un'apertura. */
  private seen: string | null = null;
  /** Il sito aperto o il suo zoom sono cambiati (serve a evidenziare il tasto rapido e il livello). */
  onChanged: (() => void) | null = null;

  constructor(
    private readonly store: SiteStore,
    private readonly deps: ResolverDeps,
    private readonly hooks: OpenHooks,
    private readonly go: (url: string) => Promise<unknown> = navigate,
    private readonly zoom: (percent: number) => Promise<unknown> = applyZoom,
    private readonly prefs: ZoomPrefs = memoryZoomPrefs(),
    /** Indirizzo della pagina aperta adesso (può essere un altro dominio, dopo un link). */
    private readonly pageUrl: () => Promise<string | null> = currentUrl,
    private readonly verifyAtStart = false,
  ) {}

  /** Zoom della pagina aperta (100 sulla home). */
  currentZoom(): number {
    return this.currentId === null ? 100 : this.prefs.zoomFor(this.currentKey);
  }

  /**
   * Tasti + e −: cambia lo zoom della pagina aperta e lo ricorda per il suo dominio. `"reset"`: torna al predefinito.
   * Ritorna il nuovo livello o null se la TV è sulla home.
   */
  async adjustZoom(dir: 1 | -1 | "reset"): Promise<number | null> {
    if (!this.current()) return null;
    // Dopo un link la pagina può essere su un altro dominio: vale quello vero, letto dal browser.
    const url = await this.pageUrl().catch(() => null);
    if (url && isHomeUrl(url)) return null;
    const key = zoomKey(url) ?? this.currentKey;
    this.currentKey = key;
    const next = dir === "reset" ? this.prefs.zoomFor(null) : stepZoom(this.prefs.zoomFor(key), dir);
    if (key) await this.prefs.setSiteZoom(key, next);
    await this.queueZoom(next);
    this.hooks.zoomed?.(next);
    this.onChanged?.();
    return next;
  }

  /** Il livello di partenza o gli zoom salvati sono cambiati: si riapplica quello della pagina aperta. */
  async refreshZoom(): Promise<void> {
    if (this.currentId === null) return;
    await this.queueZoom(this.currentZoom()).catch(() => {});
    this.onChanged?.();
  }

  /**
   * Mette in coda uno zoom. Se `stale` dice che nel frattempo è arrivata un'apertura più recente, uno zoom
   * non ancora partito si salta; uno già partito finisce, e quello più recente arriva dopo di lui.
   */
  private queueZoom(percent: number, stale?: () => boolean): Promise<void> {
    const run = this.zoomQueue.then(async () => {
      if (stale?.()) return;
      this.applied = null;
      await this.zoom(percent);
      this.applied = percent;
    });
    this.zoomQueue = run.catch(() => {});
    return run;
  }

  /** Dopo aver aperto un sito: applica lo zoom del suo dominio (o quello di partenza). */
  private async opened(site: Site, url: string, stale: () => boolean): Promise<void> {
    this.currentId = site.id;
    this.currentKey = zoomKey(this.seen ?? url); // il sito può aver già rimandato a un altro dominio
    const percent = this.prefs.zoomFor(this.currentKey);
    await this.queueZoom(percent, () => stale() || this.applied === percent).catch((e: Error) => console.error(`[zoom] ${e.message}`));
    if (!stale()) this.onChanged?.();
  }

  /**
   * La scheda della TV è su un'altra pagina (link, Indietro, riavvio di Salotto o di Chrome): si applica lo zoom
   * del suo dominio, 100 sulla home. `fresh`: scheda appena scoperta, non si sa che zoom abbia Chrome.
   */
  async pageChanged(url: string, fresh = false): Promise<void> {
    const home = isHomeUrl(url);
    const key = home ? null : zoomKey(url);
    if (!home && !key) return; // pagine interne di Chrome
    this.seen = home ? null : url;
    const last = (this.lastPage = {});
    if (fresh) this.applied = null;
    if (home && this.verifyAtStart) await this.checkZoom();
    const percent = home ? 100 : this.prefs.zoomFor(key);
    const moved = !home && this.currentId !== null && this.currentKey !== key;
    if (moved) this.currentKey = key;
    await this.queueZoom(percent, () => this.lastPage !== last || this.applied === percent).catch((e: Error) => console.error(`[zoom] ${e.message}`));
    if (moved) this.onChanged?.();
  }
  private lastPage: object | null = null;
  private checked = false;

  /**
   * Controllo all'avvio, una volta sola, con la TV sulla home: zoom di prova e subito ritorno a 100. `applyZoom` misura
   * la pagina: se un aggiornamento di Chrome ha rotto lo zoom si sa adesso, dal log, e i siti usano il ripiego.
   */
  private async checkZoom(): Promise<void> {
    if (this.checked) return;
    this.checked = true;
    const run = this.zoomQueue.then(async () => {
      this.applied = null;
      try {
        console.log(`[zoom] controllo all'avvio: ${(await this.zoom(150)) === "emulazione" ? "zoom di Chrome non funzionante, uso l'emulazione" : "zoom di Chrome a posto"}`);
      } finally {
        await this.zoom(100);
        this.applied = 100;
      }
    });
    this.zoomQueue = run.catch(() => {});
    await run.catch((e: Error) => console.error(`[zoom] controllo all'avvio non riuscito: ${e.message}`));
  }

  current(): Site | undefined {
    return this.currentId ? this.store.get(this.currentId) : undefined;
  }

  /** La scheda è tornata alla home della TV. */
  leaveSite(): void {
    if (this.currentId === null) return;
    this.currentId = null;
    this.currentKey = null;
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
      this.seen = null;
      await this.go(url);
      if (stale()) return { ok: false, superseded: true };
      await this.opened(site, url, stale);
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
