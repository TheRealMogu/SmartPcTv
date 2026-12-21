import { cdp } from "./chrome.js";

export const HUD_MS = 1_000;

/**
 * Espressione eseguita nella pagina: mostra il livello per un secondo, sopra a tutto (anche al video a schermo
 * intero). Solo API DOM, niente markup testuale: vale anche con CSP e Trusted Types. Dimensioni in `vh`: restano
 * uguali a qualunque zoom. Entra un solo valore, un numero.
 */
export function hudExpression(percent: number): string {
  return `(() => {
  const N = "salotto-zoom";
  for (const old of document.querySelectorAll(N)) old.remove();
  const host = document.createElement(N);
  host.style.setProperty("all", "initial");
  host.setAttribute("popover", "manual");
  const s = host.style;
  for (const [k, v] of Object.entries({ position: "fixed", inset: "auto", top: "6vh", left: "50%", transform: "translateX(-50%)", margin: "0", border: "0", padding: "0", background: "transparent", overflow: "visible", "pointer-events": "none", "z-index": "2147483647" })) s.setProperty(k, v);
  const box = document.createElement("div");
  box.textContent = "Zoom ${Math.round(Number(percent))}%";
  for (const [k, v] of Object.entries({ font: "600 3.6vh/1 Inter, system-ui, sans-serif", color: "#F5F5F7", background: "#1C1C1E", border: "1px solid #2C2C2E", "border-radius": "99px", padding: "2.4vh 4vh", "white-space": "nowrap" })) box.style.setProperty(k, v);
  host.attachShadow({ mode: "closed" }).append(box);
  document.documentElement.append(host);
  try { host.showPopover(); } catch { /* resta comunque in primo piano */ }
  setTimeout(() => host.remove(), ${HUD_MS});
})()`;
}

/** Mostra sulla TV il livello appena scelto. Se non si riesce, pazienza: lo zoom è già applicato. */
export async function showZoomHud(percent: number): Promise<void> {
  await cdp("Runtime.evaluate", { expression: hudExpression(percent) }).catch(() => {});
}
