/** Livelli offerti (percentuale). Gli stessi del modulo del sito e dei tasti + e − del telefono. */
export const ZOOMS = [90, 100, 110, 125, 150, 175, 200] as const;

export function normalizeZoom(v: unknown): number {
  return typeof v === "number" && (ZOOMS as readonly number[]).includes(v) ? v : 100;
}

/** Livello vicino nella scala; `dir` +1 o −1. Ai limiti resta dov'è. */
export function stepZoom(current: number, dir: 1 | -1): number {
  const i = Math.max(0, ZOOMS.indexOf(normalizeZoom(current) as (typeof ZOOMS)[number]));
  return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))]!;
}

/** Livello di partenza per una TV guardata dal divano, finché l'utente non sceglie un altro valore. */
export const START_ZOOM = 150;

/** Quanti domini con uno zoom proprio si ricordano al massimo. */
export const MAX_SITE_ZOOMS = 500;

/**
 * Chiave dello zoom per sito: il nome del dominio in minuscolo, senza `www.` davanti.
 * Null per indirizzi che non sono pagine web (http/https).
 */
export function zoomKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    return isZoomKey(host) ? host : null;
  } catch {
    return null;
  }
}

/** Nome di dominio (o indirizzo) plausibile come chiave salvata. */
export function isZoomKey(k: unknown): k is string {
  return typeof k === "string" && k.length > 0 && k.length <= 253 && /^[a-z0-9.\-:[\]]+$/.test(k);
}
