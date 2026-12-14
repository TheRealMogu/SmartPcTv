import { platform } from "./platform/index.js";
import type { PowerAction } from "./platform/types.js";

export type { PowerAction };

/** "yes", "challenge" (serve conferma grafica), "no" o "na". Solo lettura. */
export const canDo = (action: PowerAction): Promise<string> => platform().power.can(action);

/** Sospende o spegne dopo un attimo, così la conferma arriva prima al telefono e alla TV. */
export function schedule(action: PowerAction, delayMs = 1500): void {
  setTimeout(() => platform().power.run(action), delayMs);
}
