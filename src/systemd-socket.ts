// Attivazione tramite socket di systemd (solo Linux). `salotto.socket`, scritto da install.sh, ascolta su
// 127.0.0.1 e sull'indirizzo di rete locale rilevato all'installazione: quando un telefono si collega con
// Salotto fermo, systemd avvia il servizio e gli passa i socket già aperti (fd 3, 4, …).
// Il servizio avvia Node direttamente (`node --import tsx src/main.ts`): con `npm start` i socket si
// perderebbero per strada (npm e tsx avviano altri processi, che non li passano).
// Stessa politica del server: si tengono solo il loopback e indirizzi privati IPv4 sulla porta di Salotto,
// mai 0.0.0.0 né IPv6; gli altri si chiudono.
import { fstatSync } from "node:fs";
import { HOST } from "./config.js";

const isSocket = (fd: number): boolean => {
  try {
    return fstatSync(fd).isSocket();
  } catch {
    return false;
  }
};

/**
 * I socket che systemd ha passato a QUESTO processo (`LISTEN_PID` uguale al nostro pid), solo se sono davvero
 * socket. Toglie sempre le variabili, perché i processi figli non le prendano per sé.
 */
export function systemdFds(env: NodeJS.ProcessEnv = process.env, pid: number = process.pid, plat: string = process.platform, socket: (fd: number) => boolean = isSocket): number[] {
  const n = Number(env.LISTEN_FDS);
  const owner = Number(env.LISTEN_PID);
  delete env.LISTEN_FDS;
  delete env.LISTEN_PID;
  delete env.LISTEN_FDNAMES;
  if (plat !== "linux" || !Number.isInteger(n) || n < 1 || n > 16 || owner !== pid) return [];
  return Array.from({ length: n }, (_, i) => 3 + i).filter(socket);
}

/** Reti private (RFC 1918), le stesse che install.sh ammette per la regola del firewall. */
function isLanV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = p as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Che cosa è un socket ricevuto: il loopback di Salotto, la rete locale, oppure da rifiutare. */
export function socketRole(addr: { address: string; family: string; port: number } | string | null, port: number): "loopback" | "lan" | null {
  if (!addr || typeof addr === "string" || addr.port !== port || addr.family !== "IPv4") return null;
  if (addr.address === HOST) return "loopback";
  return isLanV4(addr.address) ? "lan" : null;
}
