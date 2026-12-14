import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { cdp, pressKey } from "./chrome.js";
import { HOST, PORT } from "./config.js";
import { mediaAction } from "./media.js";
import { inPlayer, readProbe, type Probe } from "./pagectx.js";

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

/** Risposta dello script nella pagina. */
export interface Reply {
  /** Il focus si è spostato (o è appena comparso) su un elemento che si vede. */
  moved?: boolean;
  focused?: boolean;
  /** In quella direzione non c'è nulla: il focus resta dov'è. */
  edge?: boolean;
  /** Nella pagina non c'è niente di cliccabile. */
  none?: boolean;
  /** OK: dove fare clic. */
  x?: number;
  y?: number;
}

/** Chiama lo script nella pagina; null se lo script non c'è (pagina di errore, scheda nuova…) o non risponde. */
async function call(cmd: string): Promise<Reply | null> {
  const fn = `window[${JSON.stringify(DPAD_FN)}]`;
  const expr = `typeof ${fn} === "function" ? ${fn}(${JSON.stringify(cmd)}) : null`;
  const r = (await cdp("Runtime.evaluate", { expression: expr, returnByValue: true })) as { result?: { value?: unknown } };
  const v = r.result?.value;
  return v && typeof v === "object" ? (v as Reply) : null;
}

/** Clic vero (di fiducia, come un mouse) alle coordinate della finestra. */
export async function clickAt(x: number, y: number): Promise<void> {
  const base = { x, y, button: "left", pointerType: "mouse" } as const;
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...base });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...base, clickCount: 1, buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...base, clickCount: 1 });
}

/** Stato del focus in una pagina di Salotto con navigazione propria: se un tasto non lo cambia, si è al bordo. */
const FOCUS = `(() => { const e = document.activeElement; if (!e) return ""; const b = e.getBoundingClientRect();
  return JSON.stringify([e.tagName, e.id, e.dataset.key, e.value, e.textContent, Math.round(b.left), Math.round(b.top)]).slice(0, 2000); })()`;

/** Cosa serve alle frecce. Le prove danno i loro. */
export interface DpadDeps {
  probe: () => Promise<Probe | null>;
  call: (cmd: string) => Promise<Reply | null>;
  key: (name: string) => Promise<void>;
  click: (x: number, y: number) => Promise<void>;
  /** Play/pausa del video; false se nella pagina non c'è un video raggiungibile. */
  playPause: () => Promise<boolean>;
  focus: () => Promise<unknown>;
}

const realDeps: DpadDeps = {
  probe: () => readProbe(),
  call: (cmd) => call(cmd).catch(() => null),
  key: pressKey,
  click: clickAt,
  playPause: async () => !(await mediaAction({ action: "playpause" })).novideo,
  focus: async () => {
    await new Promise((r) => setTimeout(r, 60));
    const r = (await cdp("Runtime.evaluate", { expression: FOCUS, returnByValue: true })) as { result?: { value?: unknown } };
    return r.result?.value;
  },
};

/** Esito per il telefono: `edge` = al bordo, non ci si è spostati (due colpetti). `sw` = larghezza dello schermo letta. */
export interface DpadResult {
  edge: boolean;
  sw?: number;
}

/**
 * Una freccia.
 * - `siteNav` (il sito ha la sua navigazione, scelta dall'utente) o player (video in riproduzione o a schermo intero): tasto vero.
 * - Altrimenti PRIMA la navigazione spaziale iniettata. Lo spostamento si misura dal focus: se la pagina dice "edge" il
 *   focus è rimasto fermo, e non si manda nessun tasto (farebbe solo scorrere la pagina).
 * - Il tasto vero resta per le pagine senza nulla di cliccabile o senza lo script.
 */
export async function dpadMove(dir: Dir, siteNav: boolean, d: DpadDeps = realDeps): Promise<DpadResult> {
  if (siteNav) return (await d.key(KEY[dir]), { edge: false });
  const p = await d.probe();
  const sw = p ? { sw: p.sw } : {};
  if (p?.selfNav) {
    const before = await d.focus();
    await d.key(KEY[dir]);
    return { edge: before === (await d.focus()), ...sw };
  }
  if (p && inPlayer(p)) {
    await d.call("forget"); // niente anello sopra il film
    await d.key(KEY[dir]);
    return { edge: false, ...sw };
  }
  const r = await d.call(dir);
  if (!r || r.none) await d.key(KEY[dir]);
  return { edge: r?.edge === true, ...sw };
}

/**
 * OK. Nel player è play/pausa. Altrove clic vero sull'elemento con l'anello; se l'anello non c'è, Invio quando si sta
 * scrivendo in un campo, altrimenti l'anello compare (il prossimo OK clicca). Senza nulla di cliccabile: Invio.
 */
export async function dpadOk(siteNav: boolean, d: DpadDeps = realDeps): Promise<void> {
  if (siteNav) return d.key("Enter");
  const p = await d.probe();
  if (p?.selfNav) return d.key("Enter");
  if (p && inPlayer(p)) {
    await d.call("forget");
    if (!(await d.playPause())) await d.key("Space"); // player in un riquadro esterno, a schermo intero
    return;
  }
  const active = ((await d.call("active")) as { active?: boolean } | null)?.active === true;
  if (!active && p?.editing) return d.key("Enter");
  const r = await d.call("ok");
  if (typeof r?.x === "number" && typeof r.y === "number") return d.click(r.x, r.y);
  if (!r || r.none) await d.key("Enter");
}

/** Il pulsante Play/Pausa: il video della pagina, oppure Spazio se il player è in un riquadro esterno a schermo intero. */
export async function playPause(d: DpadDeps = realDeps): Promise<boolean> {
  if (await d.playPause()) return true;
  if (!(await d.probe())?.fullscreen) return false;
  await d.key("Space");
  return true;
}

/** Cursore nascosto (dopo qualche secondo fermo). Il primo movimento vero lo fa ricomparire da solo. */
export async function setCursorHidden(hidden: boolean): Promise<void> {
  await call(hidden ? "hidecursor" : "showcursor").catch(() => {});
}
