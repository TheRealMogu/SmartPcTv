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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * "Impronta" dello stato di navigazione della pagina: dove sta il focus, quanto è scorsa, gli elementi
 * che il sito marca come attivi. Se un tasto non la cambia, la pagina non ha reagito.
 */
const SIGNATURE = `(() => { try {
  const r = (e) => { if (!e) return ""; const b = e.getBoundingClientRect(); return [e.tagName, e.id, Math.round(b.left), Math.round(b.top), Math.round(b.width)].join(":"); };
  const marks = [...document.querySelectorAll('[aria-selected="true"], [aria-current], [data-focused], [data-focus], [class*="focus" i], [class*="selected" i], [class*="active" i]')].slice(0, 40).map((e) => r(e) + "/" + String(e.className).slice(0, 60));
  return JSON.stringify([location.href, r(document.activeElement), scrollX, scrollY, marks]);
} catch (e) { return null; } })()`;

async function signature(): Promise<string | null> {
  try {
    const r = (await cdp("Runtime.evaluate", { expression: SIGNATURE, returnByValue: true })) as { result?: { value?: string | null } };
    return r.result?.value ?? null;
  } catch {
    return null;
  }
}

/** Pagine di Salotto con navigazione propria (impostazioni TV): marcano <html data-salotto-nav>. Solo i tasti. */
async function selfNav(): Promise<boolean> {
  try {
    const r = (await cdp("Runtime.evaluate", { expression: 'document.documentElement.hasAttribute("data-salotto-nav")', returnByValue: true })) as { result?: { value?: unknown } };
    return r.result?.value === true;
  } catch {
    return false;
  }
}

/**
 * Una freccia. Con `siteNav` (il sito ha la sua navigazione) solo il tasto freccia vero.
 * Altrimenti: prima il tasto freccia alla pagina; se la pagina non reagisce (non cambia né il
 * focus, né lo scorrimento, né gli elementi "attivi"), la navigazione spaziale iniettata sposta
 * il focus tra le card cliccabili e disegna l'anello.
 */
export async function dpadMove(dir: Dir, siteNav: boolean): Promise<void> {
  if (siteNav || (await selfNav())) return pressKey(KEY[dir]);
  const before = await signature();
  await pressKey(KEY[dir]);
  if (before === null) return; // la pagina non risponde alle letture: i tasti sono tutto ciò che si può fare
  await sleep(120);
  const after = await signature();
  if (after !== null && after === before) await call(dir);
}

/**
 * OK: se l'anello di Salotto è su un elemento, lo si clicca (clic vero). Altrimenti Invio alla
 * pagina; se nemmeno così cambia nulla, si mostra l'anello dal centro (il prossimo OK clicca).
 */
export async function dpadOk(siteNav: boolean): Promise<void> {
  if (siteNav || (await selfNav())) return pressKey("Enter");
  const st = await call("active");
  if (st && st !== "missing" && (st as { active?: boolean }).active) {
    const r = await call("ok");
    if (r && r !== "missing" && typeof r.x === "number" && typeof r.y === "number") await clickAt(r.x, r.y);
    return;
  }
  const before = await signature();
  await pressKey("Enter");
  if (before === null) return;
  await sleep(150);
  const after = await signature();
  if (after !== null && after === before) await call("ok");
}

/** Cursore nascosto (dopo qualche secondo fermo). Il primo movimento vero lo fa ricomparire da solo. */
export async function setCursorHidden(hidden: boolean): Promise<void> {
  await call(hidden ? "hidecursor" : "showcursor").catch(() => {});
}
