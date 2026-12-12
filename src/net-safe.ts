import { setMaxListeners } from "node:events";
import { isIP } from "node:net";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import type net from "node:net";
import zlib from "node:zlib";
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

/** Rifiuta subito nomi e indirizzi che puntano alla rete di casa (il controllo vero è su `guardedLookup`). */
/** Solo per le prove: permette di sostituire il giudizio sugli indirizzi e la risoluzione DNS. */
export const netPolicy = { isPrivate: isPrivateAddress, lookup: dns.lookup as typeof dns.lookup };

export function assertPublicHostName(host: string): void {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(h)) {
    if (netPolicy.isPrivate(h)) throw new Error("indirizzo privato");
    return;
  }
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa")) throw new Error("indirizzo privato");
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | Array<{ address: string; family: number }>, family?: number) => void;

/**
 * Risoluzione DNS usata *dalla connessione stessa*: l'indirizzo controllato è lo stesso a cui
 * ci si collega, quindi un nome che prima risponde pubblico e poi privato (DNS rebinding) non passa.
 */
export function guardedLookup(hostname: string, options: dns.LookupOptions | LookupCb, cb?: LookupCb): void {
  const opts = typeof options === "function" ? {} : options;
  const done = (typeof options === "function" ? options : cb)!;
  netPolicy.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
    if (err) return done(err);
    const list = addrs as unknown as Array<{ address: string; family: number }>;
    if (list.length === 0 || list.some((a) => netPolicy.isPrivate(a.address))) return done(Object.assign(new Error("indirizzo privato"), { code: "EPRIVATE" }));
    if (opts.all) return done(null, list);
    done(null, list[0]!.address, list[0]!.family);
  });
}

/** Verifica prima di collegarsi: nome plausibile e, se è già un IP, che sia pubblico. */
export async function assertPublicHost(host: string): Promise<void> {
  assertPublicHostName(host);
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h)) return;
  await new Promise<void>((res, rej) => guardedLookup(h, { all: true }, (e) => (e ? rej(e) : res())));
}

const MAX_URL = 2048;

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function getOnce(u: URL, signal: AbortSignal, maxBytes: number): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(
      u,
      {
        method: "GET",
        agent: false,
        signal,
        lookup: guardedLookup as unknown as net.LookupFunction,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5", "Accept-Language": "it,en;q=0.8", "Accept-Encoding": "gzip, deflate, br" },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        }
        const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
        const dec = enc === "gzip" || enc === "x-gzip" ? zlib.createGunzip() : enc === "deflate" ? zlib.createInflate() : enc === "br" ? zlib.createBrotliDecompress() : null;
        const src: NodeJS.ReadableStream = dec ? res.pipe(dec) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        let ended = false;
        const finish = () => {
          if (ended) return;
          ended = true;
          resolve({ status, headers: res.headers, body: Buffer.concat(chunks) });
        };
        src.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            chunks.push(c.subarray(0, c.length - (size - maxBytes)));
            res.destroy();
            return finish();
          }
          chunks.push(c);
        });
        src.on("end", finish);
        src.on("error", () => finish()); // flusso rovinato: si usa quello che c'è
        res.on("error", () => finish());
        // Con la decompressione il flusso finisce da solo (o con errore se è troncato): "close" della risposta arriva prima dei dati.
        if (!dec) res.on("close", finish);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/**
 * GET con controlli: solo http(s) senza credenziali nell'indirizzo, niente indirizzi privati
 * (controllati sull'IP di connessione, quindi anche dopo i redirect e contro il DNS rebinding),
 * redirect seguiti a mano, dimensione massima (anche dopo la decompressione), timeout.
 */
export async function safeFetch(url: string, opts: FetchOpts = {}): Promise<Fetched> {
  const { timeoutMs = 5000, maxBytes = 1024 * 1024, maxRedirects = 3 } = opts;
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (opts.signal) signals.push(opts.signal);
  const signal = AbortSignal.any(signals);
  setMaxListeners(50, signal);
  let current = url;
  for (let hop = 0; ; hop++) {
    if (current.length > MAX_URL) throw new Error("indirizzo troppo lungo");
    const u = new URL(current);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocollo non ammesso");
    if (u.username || u.password) throw new Error("credenziali nell'indirizzo");
    assertPublicHostName(u.hostname);
    const res = await getOnce(u, signal, maxBytes);
    const loc = res.headers.location;
    if (res.status >= 300 && res.status < 400 && loc) {
      if (hop >= maxRedirects) throw new Error("troppi redirect");
      current = new URL(loc, current).toString();
      continue;
    }
    return { status: res.status, finalUrl: current, contentType: String(res.headers["content-type"] ?? ""), body: res.body };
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
