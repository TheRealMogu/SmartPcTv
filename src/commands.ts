import { KEYS, goBack, goHome, insertText, pressKey } from "./chrome.js";
import type { Pointer, Button } from "./input.js";
import { stepVolume } from "./volume.js";

/** Comandi accettati su /ws (stessi nomi per telefono e script di prova). */
export type Command =
  | { type: "move"; dx: number; dy: number }
  | { type: "click"; button: Button }
  | { type: "dblclick" }
  | { type: "down"; button: Button }
  | { type: "up"; button: Button }
  | { type: "scroll"; dx: number; dy: number }
  | { type: "text"; text: string }
  | { type: "key"; key: string }
  | { type: "volume"; delta: number }
  | { type: "nav"; action: "home" | "back" };

/** Comandi frequenti (60 Hz): niente risposta, solo errori. */
export const SILENT = new Set(["move", "scroll"]);

const MAX_TEXT = 500;

const num = (v: unknown, def?: number): number | null => {
  if (v === undefined && def !== undefined) return def;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const btn = (v: unknown): Button | null => (v === undefined || v === "left" ? "left" : v === "right" ? "right" : null);

/** Valida un messaggio grezzo. null = non è un comando di input valido. */
export function parseCommand(raw: unknown): Command | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  switch (o.type) {
    case "move": {
      const dx = num(o.dx), dy = num(o.dy);
      return dx === null || dy === null ? null : { type: "move", dx, dy };
    }
    case "scroll": {
      const dx = num(o.dx, 0), dy = num(o.dy, 0);
      return dx === null || dy === null ? null : { type: "scroll", dx, dy };
    }
    case "click":
    case "down":
    case "up": {
      const button = btn(o.button);
      return button === null ? null : { type: o.type, button };
    }
    case "dblclick":
      return { type: "dblclick" };
    case "text":
      return typeof o.text === "string" && o.text.length > 0 && o.text.length <= MAX_TEXT ? { type: "text", text: o.text } : null;
    case "key":
      return typeof o.key === "string" && Object.hasOwn(KEYS, o.key) ? { type: "key", key: o.key } : null;
    case "volume": {
      const delta = num(o.delta, 5);
      return delta === null || delta === 0 || Math.abs(delta) > 25 ? null : { type: "volume", delta };
    }
    case "nav":
      return o.action === "home" || o.action === "back" ? { type: "nav", action: o.action } : null;
    default:
      return null;
  }
}

/** Esegue un comando. Ritorna dati extra per la risposta (es. il volume). */
export async function execute(cmd: Command, pointer: Pointer): Promise<Record<string, unknown>> {
  switch (cmd.type) {
    case "move":
      pointer.move(cmd.dx, cmd.dy);
      return {};
    case "scroll":
      pointer.scroll(cmd.dx, cmd.dy);
      return {};
    case "click":
      await pointer.click(cmd.button);
      return {};
    case "dblclick":
      await pointer.doubleClick();
      return {};
    case "down":
      pointer.down(cmd.button);
      return {};
    case "up":
      pointer.up(cmd.button);
      return {};
    case "text":
      await insertText(cmd.text);
      return {};
    case "key":
      await pressKey(cmd.key);
      return {};
    case "volume":
      return await stepVolume(cmd.delta);
    case "nav":
      if (cmd.action === "home") await goHome();
      else await goBack();
      return {};
  }
}
