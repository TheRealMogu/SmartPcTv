import { cdp } from "./chrome.js";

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

interface Metrics {
  cssLayoutViewport?: { clientWidth: number; clientHeight: number };
  cssVisualViewport?: { clientWidth: number; clientHeight: number };
}

/**
 * Ingrandisce la pagina come lo zoom di Chrome: la finestra "logica" della pagina si
 * restringe di `percent`/100 e ogni pixel CSS usa più pixel dello schermo
 * (`Emulation.setDeviceMetricsOverride`). Il layout reagisce come con Ctrl+più
 * (media query, vw, siti adattivi), a differenza di `body { zoom }`, e non si tocca
 * il profilo di Chrome. 100 toglie la sostituzione.
 *
 * Il fattore si ricalcola dalla dimensione reale della finestra a ogni chiamata.
 */
export async function applyZoom(percent: number, send: (m: string, p?: Record<string, unknown>) => Promise<unknown> = cdp): Promise<void> {
  const z = normalizeZoom(percent);
  await send("Emulation.clearDeviceMetricsOverride");
  if (z === 100) return;
  const m = (await send("Page.getLayoutMetrics")) as Metrics;
  const vp = m.cssVisualViewport ?? m.cssLayoutViewport;
  if (!vp || !(vp.clientWidth > 0) || !(vp.clientHeight > 0)) return;
  const f = z / 100;
  const dpr = ((await send("Runtime.evaluate", { expression: "devicePixelRatio", returnByValue: true })) as { result?: { value?: number } }).result?.value ?? 1;
  await send("Emulation.setDeviceMetricsOverride", {
    width: Math.round(vp.clientWidth / f),
    height: Math.round(vp.clientHeight / f),
    deviceScaleFactor: dpr * f,
    mobile: false,
    scale: 1,
  });
}
