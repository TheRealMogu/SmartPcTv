// Un processo di supporto sempre attivo che legge comandi a righe da stdin (non uno per pressione).
// Comandi senza risposta: si scrivono e basta. Richieste: "r ID resto" → il processo risponde "ID valore"
// oppure "ID ERR messaggio". L'ID evita di scambiare una risposta in ritardo per quella di un'altra richiesta.
import { spawn, type ChildProcess } from "node:child_process";

export type Spawn = (file: string, args: string[]) => ChildProcess;
const realSpawn: Spawn = (file, args) => spawn(file, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

interface Waiting {
  resolve: (v: string) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class LineBridge {
  private proc: ChildProcess | null = null;
  private waiting = new Map<number, Waiting>();
  private nextId = 1;
  private buf = "";

  constructor(
    private readonly file: string,
    private readonly args: string[],
    private readonly spawnFn: Spawn = realSpawn,
    private readonly name = "ponte",
  ) {}

  private ensure(): ChildProcess {
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return this.proc;
    const p = this.spawnFn(this.file, this.args);
    p.stderr?.on("data", (d: Buffer) => console.error(`[${this.name}] ${d.toString().trim()}`));
    p.stdout?.on("data", (d: Buffer) => this.onData(d.toString()));
    p.on("error", (e) => {
      console.error(`[${this.name}] non avviabile: ${e.message}`);
      this.failAll(e);
    });
    p.on("exit", () => {
      if (this.proc === p) this.proc = null;
      this.failAll(new Error(`${this.name}: processo terminato`));
    });
    p.stdin!.on("error", () => {});
    this.proc = p;
    return p;
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      const m = /^(\d+) (.*)$/.exec(line);
      const w = m ? this.waiting.get(Number(m[1])) : undefined;
      if (!m || !w) continue; // righe non richieste: ignorate
      this.waiting.delete(Number(m[1]));
      clearTimeout(w.timer);
      if (m[2]!.startsWith("ERR")) w.reject(new Error(`${this.name}: ${m[2]!.slice(3).trim() || "errore"}`));
      else w.resolve(m[2]!);
    }
  }

  private failAll(e: Error): void {
    for (const [id, w] of this.waiting) {
      clearTimeout(w.timer);
      w.reject(e);
      this.waiting.delete(id);
    }
  }

  /** Comando senza risposta. */
  send(line: string): void {
    const p = this.ensure();
    if (!p.stdin!.writable) throw new Error(`${this.name} non disponibile`);
    p.stdin!.write(line + "\n");
  }

  /** Richiesta con risposta. Il primo avvio di PowerShell può richiedere qualche secondo. */
  request(line: string, timeoutMs = 15_000): Promise<string> {
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`${this.name}: nessuna risposta a «${line}»`));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      try {
        this.send(`r ${id} ${line}`);
      } catch (e) {
        clearTimeout(timer);
        this.waiting.delete(id);
        reject(e as Error);
      }
    });
  }

  close(): void {
    this.proc?.stdin?.end();
    this.proc = null;
  }
}
