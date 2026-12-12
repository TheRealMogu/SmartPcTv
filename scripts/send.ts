// Prova da terminale dei comandi di input, senza telefono.
//   npm run send -- move 100 0
// Vedi USO qui sotto.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const USO = `uso: npm run send -- <comando> [argomenti]

  move DX DY          sposta il cursore (pixel, relativo)
  click [right]       clic sinistro (o destro)
  dblclick            doppio clic
  drag DX DY          trascina: premi, muovi di DX DY a passi, rilascia
  scroll DX DY        scroll in tacche (DY>0 = pagina in basso)
  text "testo"        scrive nel campo attivo (accenti ok)
  key NOME            Enter Backspace Tab Escape Delete Space Arrow* Home End PageUp PageDown
  volume [+N|-N]      volume a passi (default +5)
  down | up           premi / rilascia il tasto sinistro`;

const port = process.env.SALOTTO_PORT ?? "3000";
const [cmd, ...a] = process.argv.slice(2);
const n = (s: string | undefined, d = 0) => (s === undefined ? d : Number(s));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (!cmd) {
  console.error(USO);
  process.exit(2);
}

const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
await new Promise<void>((res, rej) => {
  ws.once("open", () => res());
  ws.once("error", rej);
});
// Token di "Questo PC" (permessi 0600): lo stesso che usano TV e impostazioni sul PC.
const token = readFileSync(join(process.env.SALOTTO_DIR ?? join(homedir(), ".config", "salotto"), "local.token"), "utf8").trim();
ws.send(JSON.stringify({ type: "auth", token }));
await sleep(200);

const results: unknown[] = [];
ws.on("message", (d) => {
  const m = JSON.parse(d.toString());
  if (m.type === "result" || m.type === "error") results.push(m);
});
const send = (m: object) => ws.send(JSON.stringify(m));

async function waitResult(): Promise<void> {
  for (let i = 0; i < 60 && results.length === 0; i++) await sleep(50);
  console.log(results.length ? JSON.stringify(results[0]) : "nessuna risposta");
  process.exitCode = results.length && (results[0] as { ok?: boolean }).ok ? 0 : 1;
}

switch (cmd) {
  case "move":
    send({ type: "move", dx: n(a[0]), dy: n(a[1]) });
    await sleep(100);
    console.log("inviato");
    break;
  case "scroll":
    send({ type: "scroll", dx: n(a[0]), dy: n(a[1]) });
    await sleep(100);
    console.log("inviato");
    break;
  case "drag": {
    const dx = n(a[0], 200), dy = n(a[1]);
    send({ type: "down", button: "left" });
    await sleep(150);
    for (let i = 0; i < 20; i++) {
      send({ type: "move", dx: dx / 20, dy: dy / 20 });
      await sleep(16);
    }
    await sleep(100);
    send({ type: "up", button: "left" });
    await sleep(200);
    console.log("trascinamento inviato");
    break;
  }
  case "click":
    send({ type: "click", button: a[0] === "right" ? "right" : "left" });
    await waitResult();
    break;
  case "dblclick":
  case "down":
  case "up":
    send({ type: cmd });
    await waitResult();
    break;
  case "text":
    send({ type: "text", text: a.join(" ") });
    await waitResult();
    break;
  case "key":
    send({ type: "key", key: a[0] });
    await waitResult();
    break;
  case "volume":
    send({ type: "volume", delta: n(a[0], 5) });
    await waitResult();
    break;
  default:
    console.error(USO);
    process.exitCode = 2;
}
ws.close();
