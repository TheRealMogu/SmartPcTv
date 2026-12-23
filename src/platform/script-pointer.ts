// Mouse virtuale per sistemi senza uinput: un piccolo script resta in vita e legge da stdin
// una riga per comando. Protocollo (interi):
//   m DX DY        movimento relativo in pixel
//   d L|R          pulsante giù        u L|R   pulsante su
//   w DX DY        rotellina in tacche (DY > 0 = la pagina scorre verso il basso)
import { LineBridge, type Spawn } from "./line-bridge.js";
import { clampScroll, type Button, type PointerInput } from "./types.js";

export type { Spawn };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const B = (b: Button) => (b === "right" ? "R" : "L");

export class ScriptPointer implements PointerInput {
  private readonly bridge: LineBridge;
  private wheelX = 0;
  private wheelY = 0;

  /** Con un nome di file avvia un suo processo; con un LineBridge usa quello (Windows: un solo processo anche per il volume). */
  constructor(file: string | LineBridge, args: string[] = [], spawnFn?: Spawn) {
    this.bridge = typeof file === "string" ? new LineBridge(file, args, spawnFn, "input") : file;
  }

  private send(line: string): void {
    this.bridge.send(line);
  }

  move(dx: number, dy: number): void {
    const x = Math.max(-1000, Math.min(1000, Math.round(dx)));
    const y = Math.max(-1000, Math.min(1000, Math.round(dy)));
    if (x !== 0 || y !== 0) this.send(`m ${x} ${y}`);
  }
  down(b: Button = "left"): void {
    this.send(`d ${B(b)}`);
  }
  up(b: Button = "left"): void {
    this.send(`u ${B(b)}`);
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
  scroll(dx: number, dy: number): void {
    this.wheelX = clampScroll(this.wheelX + clampScroll(dx));
    this.wheelY = clampScroll(this.wheelY + clampScroll(dy));
    const ix = Math.trunc(this.wheelX);
    const iy = Math.trunc(this.wheelY);
    if (ix === 0 && iy === 0) return;
    this.wheelX -= ix;
    this.wheelY -= iy;
    this.send(`w ${ix} ${iy}`);
  }
  close(): void {
    this.bridge.close();
  }
}
