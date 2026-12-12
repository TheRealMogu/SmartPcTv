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

/** Qualunque indirizzo (v4 o v6) che non deve essere raggiunto da richieste di scoperta. */
export function isPrivateAddress(addr: string): boolean {
  const a = addr.toLowerCase();
  if (a.includes(":")) {
    if (a === "::1" || a === "::") return true;
    if (a.startsWith("::ffff:")) return isPrivateV4(a.slice(7));
    return a.startsWith("fc") || a.startsWith("fd") || a.startsWith("fe8") || a.startsWith("fe9") || a.startsWith("fea") || a.startsWith("feb");
  }
  return isPrivateV4(a);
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
