import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

export interface LanInfo {
  iface: string;
  ip: string;
  mac: string;
  netmask: string;
  broadcast: string;
}

/** Interfacce virtuali (Docker, VPN, macchine virtuali): mai usate per il telefono. */
const VIRTUAL = /^(lo|docker|br-|veth|virbr|tun|tap|wg|tailscale|zt|vmnet|vboxnet)/;

export function isLoopbackAddr(a?: string): boolean {
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

/** Indirizzi IPv4 privati (RFC 1918), loopback e link-local. */
export function isPrivateV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = p as [number, number, number, number];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** IPv6 → 16 byte, oppure null se non è un indirizzo IPv6 valido (accetta ::, forme miste con IPv4 e zone). */
export function parseV6(addr: string): number[] | null {
  let a = addr.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]!;
  if (!a.includes(":")) return null;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (v4) {
    const p = v4[1]!.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    a = a.slice(0, -v4[1]!.length) + ((p[0]! << 8) | p[1]!).toString(16) + ":" + ((p[2]! << 8) | p[3]!).toString(16);
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const groups = [...head, ...(halves.length === 2 ? Array(fill).fill("0") : []), ...tail];
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    out.push(n >> 8, n & 255);
  }
  return out.length === 16 ? out : null;
}

/** IPv4 non raggiungibile da Internet: privati, loopback, link-local, CGNAT, documentazione, test, multicast, riservati. */
export function isNonPublicV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true; // illeggibile = non fidarsi
  const [a, b, c] = p as [number, number, number, number];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/**
 * Qualunque indirizzo (v4 o v6) che non deve essere raggiunto da richieste in uscita (anti-SSRF):
 * tutto ciò che non è un indirizzo pubblico. Le forme IPv6 che incapsulano un IPv4
 * (::ffff:a.b.c.d, NAT64, 6to4, Teredo) si giudicano dall'IPv4 contenuto.
 */
export function isPrivateAddress(addr: string): boolean {
  const a = addr.trim();
  if (!a.includes(":")) return isNonPublicV4(a);
  const b = parseV6(a);
  if (!b) return true;
  const v4 = (i: number) => `${b[i]}.${b[i + 1]}.${b[i + 2]}.${b[i + 3]}`;
  if (b.slice(0, 10).every((x) => x === 0)) {
    if (b[10] === 0xff && b[11] === 0xff) return isNonPublicV4(v4(12)); // ::ffff:a.b.c.d
    return true; // ::, ::1 e ::a.b.c.d (compatibile IPv4, obsoleto)
  }
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0)) return isNonPublicV4(v4(12)); // NAT64
  if (b[0] === 0x20 && b[1] === 0x02) return isNonPublicV4(v4(2)); // 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true; // Teredo
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentazione
  if ((b[0]! & 0xfe) === 0xfc) return true; // fc00::/7 locali
  if (b[0] === 0xfe && (b[1]! & 0xc0) >= 0x80) return true; // fe80::/10 link-local e fec0::/10
  if (b[0] === 0xff) return true; // multicast
  return false;
}

function toInt(ip: string): number {
  return ip.split(".").reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;
}
function toIp(n: number): string {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");
}
export function broadcastOf(ip: string, netmask: string): string {
  return toIp((toInt(ip) | ~toInt(netmask)) >>> 0);
}

function defaultRouteIface(): string | null {
  try {
    for (const line of readFileSync("/proc/net/route", "utf8").split("\n").slice(1)) {
      const f = line.split("\t");
      if (f[1] === "00000000" && f[0]) return f[0];
    }
  } catch {
    /* non Linux */
  }
  return null;
}

/** Interfaccia di rete locale da cui il telefono raggiunge il mini PC. */
export function lanInfo(): LanInfo | null {
  const ifaces = networkInterfaces();
  const wanted = process.env.SALOTTO_LAN_IP;
  const preferred = defaultRouteIface();
  const names = Object.keys(ifaces).sort((a, b) => Number(b === preferred) - Number(a === preferred));
  for (const name of names) {
    if (VIRTUAL.test(name)) continue;
    for (const a of ifaces[name] ?? []) {
      if (a.family !== "IPv4" || a.internal || !isPrivateV4(a.address)) continue;
      if (wanted && a.address !== wanted) continue;
      return { iface: name, ip: a.address, mac: a.mac, netmask: a.netmask, broadcast: broadcastOf(a.address, a.netmask) };
    }
  }
  return null;
}
