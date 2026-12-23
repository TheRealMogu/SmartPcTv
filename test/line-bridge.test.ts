// Ponte a righe (Windows: un solo PowerShell per mouse, volume e sospensione). Processo simulato.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { LineBridge } from "../src/platform/line-bridge.js";
import { ScriptPointer } from "../src/platform/script-pointer.js";
import { win32Power, win32Volume } from "../src/platform/win32.js";

function fakeProc(answer: (line: string) => string | null) {
  const lines: string[] = [];
  const stdout = new EventEmitter();
  const proc: any = Object.assign(new EventEmitter(), { stdout, stderr: new EventEmitter(), exitCode: null, killed: false });
  proc.stdin = Object.assign(new EventEmitter(), {
    writable: true,
    write: (s: string) => {
      const line = s.trim();
      lines.push(line);
      const a = answer(line);
      if (a !== null) setImmediate(() => stdout.emit("data", Buffer.from(a)));
      return true;
    },
    end() {},
  });
  return { proc, lines };
}

test("ponte: un solo processo per mouse e volume; risposte per numero di richiesta", async () => {
  let spawned = 0;
  const f = fakeProc((l) => {
    const m = /^r (\d+) v (get|set (\d+))$/.exec(l);
    return m ? `${m[1]} ${m[3] ?? 40} 0\r\n` : null;
  });
  const bridge = new LineBridge("powershell.exe", [], () => (spawned++, f.proc));
  const pointer = new ScriptPointer(bridge);
  const vol = win32Volume((line) => bridge.request(line));
  pointer.move(3, 4);
  assert.deepEqual(await vol.get(), { percent: 40, muted: false });
  assert.deepEqual(await vol.step(5), { percent: 45, muted: false });
  await pointer.click();
  assert.equal(spawned, 1, "un solo PowerShell, non uno per pressione");
  assert.deepEqual(f.lines, ["m 3 4", "r 1 v get", "r 2 v get", "r 3 v set 45", "d L", "u L"]);
});

test("ponte: risposta in ritardo ignorata, errore leggibile, processo caduto = richieste in attesa rifiutate e riavvio al prossimo uso", async () => {
  let spawned = 0;
  let mode: "late" | "err" | "die" = "late";
  const procs: any[] = [];
  const bridge = new LineBridge("x", [], () => {
    spawned++;
    const f = fakeProc((l) => {
      const id = /^r (\d+)/.exec(l)?.[1];
      if (!id) return null;
      if (mode === "late") return null;
      if (mode === "err") return `${id} ERR periferica audio assente\n`;
      setImmediate(() => { f.proc.exitCode = 1; f.proc.emit("exit", 1); });
      return null;
    });
    procs.push(f);
    return f.proc;
  });
  await assert.rejects(bridge.request("v get", 30), /nessuna risposta/);
  procs[0]!.proc.stdout.emit("data", Buffer.from("1 99 0\n")); // arriva tardi: nessuno la prende
  mode = "err";
  await assert.rejects(bridge.request("v get"), /periferica audio assente/);
  mode = "die";
  await assert.rejects(bridge.request("v get"), /processo terminato/);
  mode = "err";
  await assert.rejects(bridge.request("v get"), /periferica/);
  assert.equal(spawned, 2, "dopo la caduta si riparte una volta sola");
});

test("Windows: «Sospendi» passa dal ponte (PowerState.Suspend), «Spegni» da shutdown", async () => {
  const asked: string[] = [];
  const ran: string[] = [];
  const power = win32Power(async (l) => (asked.push(l), "ok"), async (f, a) => (ran.push([f, ...a].join(" ")), { stdout: "" }));
  power.run("suspend");
  power.run("poweroff");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, ["p suspend"]);
  assert.deepEqual(ran, ["shutdown /s /t 0"]);
  assert.ok(!ran.some((c) => c.includes("rundll32")), "niente rundll32 (con l'ibernazione attiva ibernava)");
});
