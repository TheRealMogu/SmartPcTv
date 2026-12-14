import { linux } from "./linux.js";
import type { Platform } from "./types.js";

let current: Platform | null = null;

/** La piattaforma del sistema in uso, scelta alla prima richiesta. */
export function platform(): Platform {
  current ??= pick(process.platform);
  return current;
}

/** Solo per le prove. */
export function usePlatform(p: Platform | null): void {
  current = p;
}

function pick(id: string): Platform {
  if (id === "linux") return linux;
  throw new Error(`Sistema non ancora supportato: ${id} (vedi docs/MULTIPIATTAFORMA.md)`);
}
