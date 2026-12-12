import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { cdp, pressKey } from "./chrome.js";
import { HOST, PORT } from "./config.js";

export type Dir = "up" | "down" | "left" | "right";
export const DIRS: readonly Dir[] = ["up", "down", "left", "right"];

/** Nome della funzione nella pagina: casuale a ogni avvio, così una pagina non lo indovina. */
export const DPAD_FN = `__s${randomBytes(10).toString("hex")}`;
const SOURCE_FILE = join(dirname(fileURLToPath(import.meta.url)), "dpad-inject.js");
const KEY: Record<Dir, string> = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };

let source: string | null = null;
/** Lo script da iniettare (con i segnaposto sostituiti). */
export async function dpadSource(): Promise<string> {
  source ??= (await readFile(SOURCE_FILE, "utf8")).replaceAll("__DPAD_FN__", DPAD_FN).replaceAll("__TV_ORIGIN__", `http://${HOST}:${PORT}`);
  return source;
}

type Result = { x?: number; y?: number; moved?: boolean; scrolled?: boolean; focused?: boolean } | "missing" | null;

/** Chiama lo script nella pagina; "missing" se lo script non c'è (pagina di errore, scheda nuova…). */
async function call(cmd: string): Promise<Result> {
  const expr = `typeof window[${JSON.stringify(DPAD_FN)}] === "function" ? window[${JSON.stringify(DPAD_FN)}](${JSON.stringify(cmd)}) : "missing"`;
  const r = (await cdp("Runtime.evaluate", { expression: expr, returnByValue: true })) as { result?: { value?: Result } };
  return r.result?.value ?? null;
}

/** Clic vero (di fiducia, come un mouse) alle coordinate della finestra. */
export async function clickAt(x: number, y: number): Promise<void> {
  const base = { x, y, button: "left", pointerType: "mouse" } as const;
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...base });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...base, clickCount: 1, buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...base, clickCount: 1 });
}

/**
 * Una freccia. `siteNav`: il sito ha la sua navigazione, si mandano i tasti freccia veri.
 * Se lo script non c'è, ripiego sui tasti veri (scorrono la pagina).
 */
export async function dpadMove(dir: Dir, siteNav: boolean): Promise<void> {
  if (!siteNav && (await call(dir)) !== "missing") return;
  await pressKey(KEY[dir]);
}

/** OK: clic sull'elemento a fuoco (o Invio con la navigazione del sito). */
export async function dpadOk(siteNav: boolean): Promise<void> {
  if (!siteNav) {
    const r = await call("ok");
    if (r && r !== "missing") {
      if (typeof r.x === "number" && typeof r.y === "number") await clickAt(r.x, r.y);
      return; // nessun elemento a fuoco: la prima pressione lo mostra, la seconda clicca
    }
    if (r !== "missing") return;
  }
  await pressKey("Enter");
}
