// doctor: controlli con sistema simulato. Nessun comando vero, nessuna modifica.
import { test } from "node:test";
import assert from "node:assert/strict";
import { report, runDoctor, type Check, type DoctorDeps } from "../src/doctor.js";
import type { Run } from "../src/platform/types.js";

function deps(id: "linux" | "darwin" | "win32", answers: Record<string, string | Error>, over: Partial<DoctorDeps> = {}): DoctorDeps & { calls: string[] } {
  const calls: string[] = [];
  const run: Run = async (file, args) => {
    const c = [file, ...args].join(" ");
    calls.push(c);
    const key = Object.keys(answers).find((k) => c.startsWith(k));
    const a = key === undefined ? new Error("non previsto") : answers[key]!;
    if (a instanceof Error) throw a;
    return { stdout: a };
  };
  const bin = id === "win32" ? "C:\\Chrome\\chrome.exe" : id === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome-stable";
  return {
    calls, run, uid: 501, node: "/usr/bin/node", execPath: "/usr/bin/node", nodeVersion: "v22.5.0", port: 3000, dataDir: "/dati",
    platform: { id, chromeBin: () => bin, tools: () => ({ git: "git", node: "/usr/bin/node", npm: "npm", path: "", keepEnv: [], warnings: [] }) },
    env: { PATH: "/usr/bin" }, exists: (p) => p === bin || /[\\/]usr[\\/]bin[\\/]google-chrome-stable$/.test(p),
    canWrite: async () => true, status: async () => 200, portFree: async () => false, lanIp: () => "10.0.0.1", dirMode: () => 0o40700,
    ...over,
  };
}
const SOCKET = "[Socket]\nListenStream=127.0.0.1:3000\nListenStream=10.0.0.1:3000\nFreeBind=yes\n";
const find = (cs: Check[], area: string) => cs.filter((c) => c.area === area);
const levels = (cs: Check[]) => Object.fromEntries(cs.map((c) => [c.area, c.level]));

test("doctor Linux: tutto presente = tutto ok, e solo comandi di lettura", async () => {
  const d = deps("linux", { "systemctl --user is-active salotto": "active", "systemctl --user cat salotto.socket": SOCKET, "systemctl --user cat": "[Unit]", "systemctl --user is-active ydotool": "active", "wpctl": "Volume: 0.40", "systemctl is-active": new Error("inactive") });
  const cs = await runDoctor(d);
  assert.deepEqual(cs.filter((c) => c.level !== "ok"), []);
  assert.equal(report(cs).failed, 0);
  assert.ok(d.calls.every((c) => !/\b(start|enable|restart|stop|set-|--add|--permanent|tee|chmod)\b/.test(c)), d.calls.join("\n"));
});

test("doctor Linux: ciò che manca ha la riga esatta per sistemarlo (sudo stampato, mai eseguito)", async () => {
  const d = deps("linux", { "systemctl --user cat": new Error("no"), "systemctl --user is-active": "inactive", "wpctl": new Error("no"), "systemctl is-active ufw": "active", "systemctl is-active firewalld": "inactive" }, { canWrite: async () => false, nodeVersion: "v20.11.0", dirMode: () => 0o40755, status: async () => null, portFree: async () => true, execPath: "/home/u/.local/share/fnm/node-versions/v22/installation/bin/node" });
  const cs = await runDoctor(d);
  const l = levels(cs);
  assert.equal(find(cs, "Node")[0]!.level, "fail");
  assert.match(find(cs, "Node")[1]!.fix![0]!, /fnm use system/);
  assert.equal(l.Servizio, "fail");
  assert.equal(l.Input, "fail");
  assert.deepEqual(find(cs, "Input")[0]!.fix, ["systemctl --user enable --now ydotool.service"]);
  assert.match(find(cs, "Permessi")[0]!.fix![0]!, /70-salotto-uinput\.rules/);
  assert.deepEqual(find(cs, "Dati")[0]!.fix, ['chmod 700 "/dati"']);
  assert.equal(l.Porta, "warn");
  assert.equal(l.Firewall, "warn");
  assert.ok(!d.calls.some((c) => c.startsWith("sudo")), "il doctor non lancia mai sudo");
  assert.ok(report(cs).failed >= 5);
});

test("doctor Linux: firewalld senza regola per la 3000 = da sistemare; con la regola = ok", async () => {
  const base = { "systemctl --user": "active", "wpctl": "Volume: 0.40", "systemctl is-active firewalld": "active", "systemctl is-active ufw": "inactive" };
  const no = await runDoctor(deps("linux", { ...base, "firewall-cmd": "" }));
  assert.equal(find(no, "Firewall")[0]!.level, "fail");
  const yes = await runDoctor(deps("linux", { ...base, "firewall-cmd": 'rule family="ipv4" source address="10.0.0.0/24" port port="3000" protocol="tcp" accept' }));
  assert.equal(find(yes, "Firewall")[0]!.level, "ok");
});

test("doctor: porta occupata da altro, nessuna rete locale", async () => {
  const cs = await runDoctor(deps("linux", { "systemctl": "active", "wpctl": "x" }, { status: async () => 404, portFree: async () => false, lanIp: () => null }));
  assert.equal(find(cs, "Porta")[0]!.level, "fail");
  assert.match(find(cs, "Porta")[0]!.fix![0]!, /lsof -nP -iTCP:3000/);
  assert.equal(find(cs, "Rete")[0]!.level, "warn");
});

test("doctor macOS (simulato): Accessibilità mancante → apre la schermata giusta; firewall attivo con Node bloccato", async () => {
  const d = deps("darwin", { "/bin/launchctl print gui/501/it.salotto.server": "state = running", "/usr/bin/osascript -l JavaScript": "false", "/usr/bin/osascript -e get volume settings": "output volume:40, output muted:false", "/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate": "Firewall is enabled. (State = 1)", "/usr/libexec/ApplicationFirewall/socketfilterfw --getappblocked": "The application is blocked" });
  const cs = await runDoctor(d);
  const perm = find(cs, "Permessi")[0]!;
  assert.equal(perm.level, "warn");
  assert.equal(perm.fix![0], 'open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"');
  assert.match(perm.detail, /non permette di farlo da script/);
  assert.equal(find(cs, "Servizio")[0]!.level, "ok");
  assert.match(find(cs, "Firewall")[0]!.fix!.join("\n"), /--unblockapp "\/usr\/bin\/node"/);
});

test("doctor Windows (simulato): attività, regola firewall, rete pubblica, ibernazione", async () => {
  const d = deps("win32", { "schtasks.exe /Query": "Nome attività: \\Salotto", "powershell.exe -NoProfile -NonInteractive -Command $PSVersionTable": "5", "powershell.exe -NoProfile -NonInteractive -Command @(Get-NetFirewallRule": "0", "powershell.exe -NoProfile -NonInteractive -Command (Get-NetConnectionProfile": "Public", "reg.exe": "    HibernateEnabled    REG_DWORD    0x1" }, { dirMode: () => 0o40777 });
  const cs = await runDoctor(d);
  const l = levels(cs);
  assert.equal(l.Servizio, "ok");
  assert.equal(l.Firewall, "fail");
  assert.equal(l.Rete === "warn" || find(cs, "Rete").some((c) => c.level === "warn"), true);
  assert.match(find(cs, "Sospensione")[0]!.fix![0]!, /powercfg \/hibernate off/);
  assert.equal(find(cs, "Dati")[0]!.level, "ok", "su Windows i permessi POSIX non contano");
});

test("doctor Linux: socket di systemd con l'indirizzo di adesso = ok; indirizzo cambiato = rilancia ./install.sh (e prenotazione DHCP)", async () => {
  const base = { "systemctl --user is-active": "active", "systemctl --user cat": SOCKET, "wpctl": "x", "systemctl is-active": new Error("inactive") };
  const same = await runDoctor(deps("linux", base));
  assert.equal(find(same, "Avvio dal telefono")[0]!.level, "ok");
  const moved = await runDoctor(deps("linux", base, { lanIp: () => "10.0.0.2" }));
  const c = find(moved, "Avvio dal telefono")[0]!;
  assert.equal(c.level, "warn");
  assert.match(c.detail, /ascolta su 10\.0\.0\.1, ma ora il PC ha 10\.0\.0\.2/);
  assert.match(c.detail, /prenotazione DHCP/);
  assert.match(c.fix![0]!, /^\.\/install\.sh/);
  const none = await runDoctor(deps("linux", { ...base, "systemctl --user cat salotto.socket": new Error("no"), "systemctl --user cat": "[Unit]" }));
  assert.equal(find(none, "Avvio dal telefono")[0]!.level, "warn", "socket non installato (installazione precedente)");
  const wide = await runDoctor(deps("linux", { ...base, "systemctl --user cat": "[Socket]\nListenStream=3000\n" }));
  assert.equal(find(wide, "Avvio dal telefono")[0]!.level, "fail", "solo porta = tutte le interfacce");
  const wide2 = await runDoctor(deps("linux", { ...base, "systemctl --user cat": "[Socket]\nListenStream=0.0.0.0:3000\n" }));
  assert.equal(find(wide2, "Avvio dal telefono")[0]!.level, "fail");
});

test("doctor Linux: Salotto fermo con il socket attivo = nessuna richiesta alla porta (non lo avvia)", async () => {
  let asked = 0;
  const d = deps("linux", { "systemctl --user is-active salotto.service": new Error("inactive"), "systemctl --user is-active": "active", "systemctl --user cat": SOCKET, "wpctl": "x", "systemctl is-active": new Error("inactive") }, { status: async () => (asked++, 200) });
  const cs = await runDoctor(d);
  assert.equal(asked, 0);
  assert.equal(find(cs, "Porta")[0]!.level, "ok");
  assert.match(find(cs, "Porta")[0]!.detail, /parte alla prima connessione/);
});
