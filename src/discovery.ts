import { Resolver } from "node:dns/promises";
import { connect } from "node:net";
import { isPrivateAddress } from "./network.js";
import { Semaphore, withTimeout } from "./net-safe.js";

export interface DiscoveryDeps {
  /** Indirizzi pubblici del nome, oppure [] se non risolve o punta a reti private. */
  dns(host: string): Promise<string[]>;
  /** true se la porta 443 accetta la connessione. */
  tcp(ip: string, timeoutMs: number): Promise<boolean>;
  /** true se la pagina supera la verifica (firma compresa). */
  page(host: string): Promise<boolean>;
}

/** Indirizzi provati al massimo per ogni nome: basta a coprire un round robin senza trasformare un nome in una raffica. */
export const MAX_IPS_PER_HOST = 4;

/** IPv4 e IPv6 a turno: quattro IPv4 irraggiungibili non devono nascondere un IPv6 che funziona (e viceversa). */
export function interleave(ips: string[]): string[] {
  const v6 = ips.filter((i) => i.includes(":"));
  const v4 = ips.filter((i) => !i.includes(":"));
  const out: string[] = [];
  for (let i = 0; i < Math.max(v4.length, v6.length); i++) {
    if (i < v4.length) out.push(v4[i]!);
    if (i < v6.length) out.push(v6[i]!);
  }
  return out;
}

export interface DiscoveryOpts {
  base: string;
  tlds: string[];
  /** Il dominio candidato deve combaciare. */
  matches: (host: string) => boolean;
  dnsConcurrency?: number;
  tcpConcurrency?: number;
  tcpTimeoutMs?: number;
  httpConcurrency?: number;
  /** Tetto complessivo per DNS e TCP. */
  budgetMs?: number;
  signal?: AbortSignal;
}

/**
 * Scoperta in tre fasi, ognuna restringe l'elenco della precedente:
 * DNS → TCP 443 → pagina e firma. Un dominio passa alla fase dopo appena supera la
 * precedente, ma non salta mai una fase. Ritorna gli host validi in ordine di priorità.
 */
export async function discover(deps: DiscoveryDeps, o: DiscoveryOpts): Promise<string[]> {
  const dnsSem = new Semaphore(o.dnsConcurrency ?? 50);
  const tcpSem = new Semaphore(o.tcpConcurrency ?? 50);
  const httpSem = new Semaphore(o.httpConcurrency ?? 20);
  const tcpMs = o.tcpTimeoutMs ?? 1500;
  const started = Date.now();
  const budgetMs = o.budgetMs ?? 4000;
  const hosts = o.tlds.map((t) => `${o.base}.${t}`).filter((h) => o.matches(h));
  const ok: boolean[] = new Array(hosts.length).fill(false);
  const settled: boolean[] = new Array(hosts.length).fill(false);

  return await new Promise<string[]>((resolve) => {
    let pending = hosts.length;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(hosts.filter((_, i) => ok[i]));
    };
    const check = () => {
      // Uscita anticipata: il primo ok ha davanti solo candidati già chiusi.
      const first = ok.indexOf(true);
      if (first >= 0 && settled.slice(0, first).every(Boolean)) finish();
      else if (pending === 0) finish();
    };
    // Il timer può scattare un millisecondo prima di quanto dica Date.now(): una volta scattato, il budget è finito.
    let expired = false;
    const stopped = () => expired || o.signal?.aborted || Date.now() - started >= budgetMs;
    /** Un tentativo DNS/TCP già partito si lascia da parte appena scade il budget o arriva l'annullamento (il risultato vale "no"). */
    const bounded = <T>(p: Promise<T>, none: T): Promise<T> =>
      new Promise<T>((resolve) => {
        const left = Math.max(0, started + budgetMs - Date.now());
        const settle = (v: T) => {
          clearTimeout(t);
          o.signal?.removeEventListener("abort", onAbort);
          resolve(v);
        };
        const t = setTimeout(() => {
          expired = true;
          settle(none);
        }, left);
        const onAbort = () => settle(none);
        o.signal?.addEventListener("abort", onAbort, { once: true });
        p.then(settle, () => settle(none));
      });
    o.signal?.addEventListener("abort", finish, { once: true });
    if (hosts.length === 0) return finish();

    hosts.forEach((host, i) => {
      void (async () => {
        try {
          const ips = await dnsSem.run(async () => (stopped() ? [] : await bounded(deps.dns(host), [] as string[])));
          if (ips.length === 0 || stopped()) return;
          // Più indirizzi per nome (round robin, IPv4 e IPv6): si provano in ordine, nei limiti di concorrenza e budget.
          let up = false;
          for (const ip of interleave(ips).slice(0, MAX_IPS_PER_HOST)) {
            if (stopped()) break;
            up = await tcpSem.run(async () => (stopped() ? false : await bounded(deps.tcp(ip, tcpMs), false)));
            if (up) break;
          }
          if (!up || o.signal?.aborted) return;
          ok[i] = await httpSem.run(async () => (o.signal?.aborted ? false : await deps.page(host)));
        } catch {
          /* candidato scartato */
        } finally {
          settled[i] = true;
          pending--;
          check();
        }
      })();
    });
  });
}

/** Quello che serve del risolutore (c-ares). Sostituibile nelle prove. */
export interface DnsLike {
  resolve4(host: string): Promise<string[]>;
  resolve6(host: string): Promise<string[]>;
}

/** Implementazione vera: c-ares (veramente asincrona, non il pool di getaddrinfo) e socket TCP. */
export function realDiscoveryDeps(page: (host: string) => Promise<boolean>, resolver: DnsLike = new Resolver({ timeout: 1500, tries: 1 })): DiscoveryDeps {
  const family = async (f: () => Promise<string[]>): Promise<string[]> => (await withTimeout(f(), 2500).catch(() => null)) ?? [];
  return {
    async dns(host) {
      // A e AAAA insieme. Prima gli IPv4, poi gli IPv6. Un solo indirizzo privato scarta il nome (rebinding).
      const [v4, v6] = await Promise.all([family(() => resolver.resolve4(host)), family(() => resolver.resolve6(host))]);
      const ips = [...new Set([...v4, ...v6])];
      if (ips.length === 0 || ips.some(isPrivateAddress)) return [];
      return ips;
    },
    tcp(ip, timeoutMs) {
      return new Promise((resolve) => {
        const s = connect({ host: ip, port: 443, timeout: timeoutMs });
        const end = (v: boolean) => {
          s.destroy();
          resolve(v);
        };
        s.once("connect", () => end(true));
        s.once("timeout", () => end(false));
        s.once("error", () => end(false));
      });
    },
    page,
  };
}
