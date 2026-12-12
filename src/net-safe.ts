import { setMaxListeners } from "node:events";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { isPrivateAddress } from "./network.js";

export const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

export interface Fetched {
  status: number;
  finalUrl: string;
  contentType: string;
  body: Buffer;
}

export interface FetchOpts {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

/** Rifiuta nomi che puntano alla rete di casa: il mini PC non deve collegarsi a macchine della LAN. */
export async function assertPublicHost(host: string): Promise<void> {
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h)) {
    if (isPrivateAddress(h)) throw new Error("indirizzo privato");
    return;
  }
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) throw new Error("indirizzo privato");
  const addrs = await lookup(h, { all: true });
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) throw new Error("indirizzo privato");
}

/**
 * GET con controlli: solo http(s), niente indirizzi privati (anche dopo i redirect,
 * seguiti a mano), dimensione massima, timeout.
 */
export async function safeFetch(url: string, opts: FetchOpts = {}): Promise<Fetched> {
  const { timeoutMs = 5000, maxBytes = 1024 * 1024, maxRedirects = 3 } = opts;
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (opts.signal) signals.push(opts.signal);
  const signal = AbortSignal.any(signals);
  setMaxListeners(50, signal);
  let current = url;
  for (let hop = 0; ; hop++) {
    const u = new URL(current);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocollo non ammesso");
    await assertPublicHost(u.hostname);
    const res = await fetch(u, {
      redirect: "manual",
      signal,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5", "Accept-Language": "it,en;q=0.8" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      if (hop >= maxRedirects) throw new Error("troppi redirect");
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    if (res.body) {
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += c.length;
        if (size > maxBytes) {
          chunks.push(Buffer.from(c.subarray(0, c.length - (size - maxBytes))));
          await res.body.cancel().catch(() => {});
          break;
        }
        chunks.push(Buffer.from(c));
      }
    }
    return { status: res.status, finalUrl: current, contentType: res.headers.get("content-type") ?? "", body: Buffer.concat(chunks) };
  }
}

/** Limita quante operazioni girano insieme. */
export class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/** Promise che scade: risolve con `undefined` invece di restare appesa. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(undefined);
      },
    );
  });
}
