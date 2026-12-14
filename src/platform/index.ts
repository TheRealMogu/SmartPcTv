import { darwin } from "./darwin.js";
import { linux } from "./linux.js";
import { win32 } from "./win32.js";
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
  if (id === "darwin") return darwin;
  if (id === "win32") return win32;
  throw new Error(`Sistema non supportato: ${id} (vedi docs/MULTIPIATTAFORMA.md)`);
}
