// Mouse virtuale per sistemi senza uinput: un piccolo script resta in vita e legge da stdin
// una riga per comando. Protocollo (interi):
//   m DX DY        movimento relativo in pixel
//   d L|R          pulsante giù        u L|R   pulsante su
//   w DX DY        rotellina in tacche (DY > 0 = la pagina scorre verso il basso)
import { spawn, type ChildProcess } from "node:child_process";
import { clampScroll, type Button, type PointerInput } from "./types.js";

export type Spawn = (file: string, args: string[]) => ChildProcess;
const realSpawn: Spawn = (file, args) => spawn(file, args, { stdio: ["pipe", "ignore", "pipe"] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const B = (b: Button) => (b === "right" ? "R" : "L");

export class ScriptPointer implements PointerInput {
  private proc: ChildProcess | null = null;
  private wheelX = 0;
  private wheelY = 0;

  constructor(
    private readonly file: string,
    private readonly args: string[],
    private readonly spawnFn: Spawn = realSpawn,
  ) {}

  private bridge(): ChildProcess {
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return this.proc;
    const p = this.spawnFn(this.file, this.args);
    p.stderr?.on("data", (d: Buffer) => console.error(`[input] ${d.toString().trim()}`));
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
    this.proc?.stdin?.end();
    this.proc = null;
  }
}
