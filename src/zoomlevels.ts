/** Livelli offerti (percentuale). Gli stessi del modulo del sito e dei tasti + e − del telefono. */
export const ZOOMS = [100, 125, 150, 175, 200] as const;

export function normalizeZoom(v: unknown): number {
  return typeof v === "number" && (ZOOMS as readonly number[]).includes(v) ? v : 100;
}

/** Livello vicino nella scala; `dir` +1 o −1. Ai limiti resta dov'è. */
export function stepZoom(current: number, dir: 1 | -1): number {
  const i = Math.max(0, ZOOMS.indexOf(normalizeZoom(current) as (typeof ZOOMS)[number]));
  return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))]!;
}
