import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const BRIDGE = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "uinput-bridge.py");

// Codici Linux input-event-codes.h
const EV_KEY = 1;
const EV_REL = 2;
const REL_X = 0;
const REL_Y = 1;
const REL_HWHEEL = 6;
const REL_WHEEL = 8;
const BTN_LEFT = 0x110;
const BTN_RIGHT = 0x111;
const SYN = "0 0 0";

import { clampScroll, type Button, type PointerInput } from "./platform/types.js";
export type { Button };
const BTN: Record<Button, number> = { left: BTN_LEFT, right: BTN_RIGHT };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Mouse virtuale via ydotoold (uinput): il cursore è quello vero del sistema,
 * visibile su qualunque pagina. Parla col demone attraverso uinput-bridge.py.
 */
export class Pointer implements PointerInput {
  private proc: ChildProcess | null = null;
  private wheelX = 0;
  private wheelY = 0;

  private bridge(): ChildProcess {
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return this.proc;
    const p = spawn("python3", ["-I", BRIDGE], { stdio: ["pipe", "ignore", "pipe"] });
    p.stderr!.on("data", (d: Buffer) => console.error(`[input] ${d.toString().trim()}`));
    p.on("error", (e) => console.error(`[input] ponte non avviabile: ${e.message}`));
    p.on("exit", () => {
      if (this.proc === p) this.proc = null;
    });
    p.stdin!.on("error", () => {});
    this.proc = p;
    return p;
  }

  private send(line: string): void {
    const p = this.bridge();
    if (!p.stdin!.writable) throw new Error("ponte input non disponibile");
    p.stdin!.write(line + "\n");
  }

  /** Movimento relativo in pixel. Interi, limitati per sicurezza. */
  move(dx: number, dy: number): void {
    const x = Math.max(-1000, Math.min(1000, Math.round(dx)));
    const y = Math.max(-1000, Math.min(1000, Math.round(dy)));
    if (x === 0 && y === 0) return;
    this.send(`${EV_REL} ${REL_X} ${x} ${EV_REL} ${REL_Y} ${y} ${SYN}`);
  }

  private button(b: Button, down: boolean): void {
    this.send(`${EV_KEY} ${BTN[b]} ${down ? 1 : 0} ${SYN}`);
  }

  down(b: Button = "left"): void {
    this.button(b, true);
  }

  up(b: Button = "left"): void {
    this.button(b, false);
  }

  async click(b: Button = "left"): Promise<void> {
    this.down(b);
    await sleep(25);
    this.up(b);
  }

  async doubleClick(): Promise<void> {
    await this.click("left");
    await sleep(70);
    await this.click("left");
  }

  /**
   * Scroll in "tacche" della rotellina, anche frazionarie: il resto si
   * accumula e parte quando arriva a una tacca intera.
   * dy > 0 = la pagina scorre verso il basso.
   */
  scroll(dx: number, dy: number): void {
    this.wheelX = clampScroll(this.wheelX + clampScroll(dx));
    this.wheelY = clampScroll(this.wheelY + clampScroll(dy));
    const ix = Math.trunc(this.wheelX);
    const iy = Math.trunc(this.wheelY);
    if (ix === 0 && iy === 0) return;
    this.wheelX -= ix;
    this.wheelY -= iy;
    const parts: string[] = [];
    // REL_WHEEL positivo = rotellina in avanti = pagina verso l'alto, quindi si inverte.
    if (iy !== 0) parts.push(`${EV_REL} ${REL_WHEEL} ${-iy}`);
    if (ix !== 0) parts.push(`${EV_REL} ${REL_HWHEEL} ${ix}`);
    this.send(`${parts.join(" ")} ${SYN}`);
  }

  close(): void {
    this.proc?.stdin?.end();
    this.proc = null;
  }
}
