import { cdp } from "./chrome.js";

export { ZOOMS, normalizeZoom, stepZoom } from "./zoomlevels.js";
import { normalizeZoom } from "./zoomlevels.js";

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
