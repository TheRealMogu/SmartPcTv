import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export type PowerAction = "suspend" | "poweroff";

/** "yes", "challenge" (serve conferma grafica), "no" o "na". Solo lettura. */
export async function canDo(action: PowerAction): Promise<string> {
  const method = action === "suspend" ? "CanSuspend" : "CanPowerOff";
  try {
    const { stdout } = await run(
      "busctl",
      ["--system", "call", "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", method],
      { timeout: 3000 },
    );
    return /"([^"]*)"/.exec(stdout)?.[1] ?? "na";
  } catch {
    return "na";
  }
}

/**
 * systemctl suspend / poweroff come utente della sessione (polkit, niente sudo).
 * Parte dopo un attimo, così la conferma arriva prima al telefono e alla TV.
 */
export function schedule(action: PowerAction, delayMs = 1500): void {
  setTimeout(() => {
    execFile("systemctl", [action], (err) => {
      if (err) console.error(`[power] systemctl ${action}: ${err.message}`);
    });
  }, delayMs);
}
