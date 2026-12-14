import { KEYS, goBack, goHome, insertText, pressKey } from "./chrome.js";
import { DIRS, dpadMove, dpadOk, playPause, type Dir } from "./dpad.js";
import { clampScroll, type PointerInput as Pointer, type Button } from "./platform/types.js";
import { mediaAction, type MediaCmd } from "./media.js";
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
  | { type: "nav"; action: "home" | "back" }
  | { type: "nav"; action: "dir"; dir: Dir }
  | { type: "nav"; action: "ok" }
  | ({ type: "media" } & MediaCmd);

/** Comandi frequenti (60 Hz, o frecce tenute premute): niente risposta, solo errori. */
export const SILENT = new Set(["move", "scroll"]);
const MEDIA_ACTIONS = ["playpause", "seek", "seekto", "fullscreen", "subs", "speed", "next"];
export const isSilent = (c: Command): boolean => SILENT.has(c.type) || (c.type === "nav" && c.action === "dir");

/** Le frecce e OK si eseguono una dopo l'altra, nell'ordine in cui arrivano. */
export const isOrdered = (c: Command): boolean => c.type === "text" || c.type === "key" || c.type === "media" || (c.type === "nav" && (c.action === "dir" || c.action === "ok"));

/** Cosa serve ai comandi dal resto del server (sito aperto, navigazione propria del sito). */
export interface ExecDeps {
  /** Il sito aperto vuole le frecce vere invece del focus visivo? */
  siteNav: () => boolean;
  /** Larghezza dello schermo letta nella pagina. */
  onScreen?: (width: number) => void;
}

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
      return dx === null || dy === null ? null : { type: "scroll", dx: clampScroll(dx), dy: clampScroll(dy) };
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
    case "media": {
      if (typeof o.action !== "string" || !MEDIA_ACTIONS.includes(o.action)) return null;
      if (o.action === "seek") {
        const d = num(o.delta);
        return d === null || d === 0 || Math.abs(d) > 600 ? null : { type: "media", action: "seek", delta: d };
      }
      if (o.action === "seekto") {
        const f = num(o.fraction);
        return f === null || f < 0 || f > 1 ? null : { type: "media", action: "seekto", fraction: f };
      }
      return { type: "media", action: o.action } as Command;
    }
    case "nav":
      if (o.action === "home" || o.action === "back") return { type: "nav", action: o.action };
      if (o.action === "ok") return { type: "nav", action: "ok" };
      if (o.action === "dir" && typeof o.dir === "string" && (DIRS as readonly string[]).includes(o.dir)) return { type: "nav", action: "dir", dir: o.dir as Dir };
      return null;
    default:
      return null;
  }
}

/** Esegue un comando. Ritorna dati extra per la risposta (es. il volume). */
export async function execute(cmd: Command, pointer: Pointer, deps: ExecDeps = { siteNav: () => false }): Promise<Record<string, unknown>> {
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
      else if (cmd.action === "back") await goBack();
      else if (cmd.action === "dir") {
        const r = await dpadMove(cmd.dir, deps.siteNav());
        if (r.sw) deps.onScreen?.(r.sw);
        return r.edge ? { edge: true } : {};
      } else await dpadOk(deps.siteNav());
      return {};
    case "media": {
      const { type: _t, ...m } = cmd;
      if (m.action === "playpause") return { ok: await playPause() };
      return { ...(await mediaAction(m as MediaCmd)) };
    }
  }
}
