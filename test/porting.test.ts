// Porting: le parti di macOS e Windows con il sistema simulato (comandi registrati, risposte finte).
// Gira su ogni sistema: nessun comando vero viene lanciato. Su macchine vere si prova a mano (docs/PORTING-STATO.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isUnstableNode, mainChromeProcesses, parsePidLines, stableNode, usesProfile } from "../src/platform/common.js";
import { DARWIN_VIRTUAL, darwinProcesses, darwinRoutes, darwinTools, parseRouteGet } from "../src/platform/darwin.js";
import { LINUX_VIRTUAL, linuxDefaultInterface, linuxTools } from "../src/platform/linux.js";
import { WIN_VIRTUAL, win32Processes, win32Tools } from "../src/platform/win32.js";
import { platform, usePlatform } from "../src/platform/index.js";
import type { Routes, Run } from "../src/platform/types.js";
import { lanInfo } from "../src/network.js";

const recorder = (answer: (cmd: string) => string) => {
  const calls: string[] = [];
  const run: Run = async (file, args) => {
    const c = [file, ...args].join(" ");
    calls.push(c);
    return { stdout: answer(c) };
  };
  return { run, calls };
};

test("Node stabile: fnm, nvm, volta e cartelle temporanee non vanno nei servizi; si usa quello di sistema", () => {
  for (const bad of ["/home/u/.local/share/fnm/node-versions/v22.1.0/installation/bin/node", "/run/user/1000/fnm_multishells/123_456/bin/node", "/home/u/.nvm/versions/node/v22/bin/node", "/Users/u/.volta/tools/image/node/22/bin/node", "/var/folders/ab/T/node", "C:\\Users\\u\\AppData\\Roaming\\fnm\\node-versions\\v22\\installation\\node.exe", "C:\\Users\\u\\AppData\\Local\\Temp\\x\\node.exe"]) {
    assert.equal(isUnstableNode(bad, "/tmp"), true, bad);
  }
  for (const ok of ["/usr/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node", "C:\\Program Files\\nodejs\\node.exe"]) assert.equal(isUnstableNode(ok, "/tmp"), false, ok);
  assert.equal(isUnstableNode("/tmp/x/node", "/tmp"), true);
  const has = (...p: string[]) => (x: string) => p.includes(x);
  assert.deepEqual(stableNode("/opt/homebrew/bin/node", ["/opt/homebrew/bin/node"], has()), { node: "/opt/homebrew/bin/node", warnings: [] });
  const r = stableNode("/home/u/.nvm/versions/node/v22/bin/node", ["/opt/homebrew/bin/node", "/usr/local/bin/node"], has("/usr/local/bin/node"));
  assert.equal(r.node, "/usr/local/bin/node");
  assert.match(r.warnings[0]!, /può sparire/);
  const none = stableNode("/home/u/.nvm/versions/node/v22/bin/node", ["/opt/homebrew/bin/node"], has());
  assert.equal(none.node, "/home/u/.nvm/versions/node/v22/bin/node");
  assert.match(none.warnings[0]!, /non trovo un Node di sistema/);
});

test("strumenti dell'aggiornamento: Linux invariato; macOS Homebrew; Windows cartella di installazione", () => {
  assert.deepEqual(linuxTools(), { git: "/usr/bin/git", node: "/usr/bin/node", npm: "/usr/bin/npm", path: "/usr/bin:/usr/local/bin:/bin", keepEnv: [], warnings: [] });
  const mac = darwinTools("/Users/u/.nvm/versions/node/v22/bin/node", (p) => p === "/opt/homebrew/bin/node" || p === "/usr/bin/git");
  assert.equal(mac.node, "/opt/homebrew/bin/node");
  assert.equal(mac.git, "/usr/bin/git");
  assert.match(mac.npm, /lib[\\/]node_modules[\\/]npm[\\/]bin[\\/]npm-cli\.js$/);
  assert.ok(mac.path.startsWith("/opt/homebrew/bin:"));
  assert.equal(mac.warnings.length, 1);
  const win = win32Tools({ ProgramFiles: "C:\\Program Files", SystemRoot: "C:\\Windows" }, "C:\\Program Files\\nodejs\\node.exe", (p) => p.endsWith("git.exe"));
  assert.equal(win.node, "C:\\Program Files\\nodejs\\node.exe");
  assert.match(win.npm, /node_modules[\\/]npm[\\/]bin[\\/]npm-cli\.js$/);
  assert.match(win.git, /Git[\\/]cmd[\\/]git\.exe$/);
  assert.ok(win.keepEnv.includes("SystemRoot") && win.keepEnv.includes("APPDATA"));
  assert.deepEqual(win.warnings, []);
});

test("profilo dedicato nella riga di comando: virgolette e spazi di Windows, maiuscole solo dove contano", () => {
  const prof = "C:\\Users\\Nome Cognome\\AppData\\Roaming\\Salotto\\chrome-profile";
  assert.equal(usesProfile(`"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" "--user-data-dir=${prof}" --remote-debugging-port=0 --start-fullscreen`, prof, true), true);
  assert.equal(usesProfile(`chrome.exe --user-data-dir="${prof.toLowerCase()}" --no-first-run`, prof, true), true);
  assert.equal(usesProfile(`chrome.exe "--user-data-dir=${prof}-altro"`, prof, true), false, "un altro profilo non è il nostro");
  assert.equal(usesProfile(`chrome.exe`, prof, true), false, "il Chrome di tutti i giorni (profilo predefinito) non è il nostro");
  const mac = "/Users/u/Library/Application Support/Salotto/chrome-profile";
  assert.equal(usesProfile(`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=${mac} --remote-debugging-port=0`, mac, false), true);
  assert.equal(usesProfile(`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=${mac.toUpperCase()}`, mac, false), false);
});

test("processi di Chrome: si tengono solo i principali con --user-data-dir", () => {
  const lines = parsePidLines("  101\tchrome.exe --user-data-dir=C:\\p --start-fullscreen\r\n102\tchrome.exe --type=renderer --user-data-dir=C:\\p\r\n103\tchrome.exe\r\nxx\tnon un pid\r\n1 init --user-data-dir=x\r\n");
  assert.deepEqual(mainChromeProcesses(lines), [{ pid: 101, commandLine: "chrome.exe --user-data-dir=C:\\p --start-fullscreen" }]);
});

test("macOS (simulato): processi con ps, rotta con route, mai /proc", async () => {
  const r = recorder((c) => {
    if (c === "/bin/ps -p 42 -o command=") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/p --remote-debugging-port=0\n";
    if (c === "/bin/ps -p 42 -o stat=") return "S\n";
    if (c === "/bin/ps -p 43 -o stat=") return "Z\n";
    if (c.startsWith("/bin/ps -axww")) return "  42 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/p\n  44 /Applications/Google Chrome.app/Contents/Frameworks/Helper --type=renderer --user-data-dir=/p\n";
    if (c === "/sbin/route -n get default") return "   route to: default\ndestination: default\n  interface: en0\n";
    return "";
  });
  const p = darwinProcesses(r.run);
  assert.equal(p.profileLockHasPid, true);
  assert.match((await p.commandLine(42))!, /--user-data-dir=\/p/);
  assert.equal(await p.commandLine(-1), null, "pid non valido: nessun comando");
  assert.equal(await p.isZombie(42), false);
  assert.equal(await p.isZombie(43), true);
  assert.deepEqual((await p.chromeProcesses()).map((x) => x.pid), [42]);
  const routes = darwinRoutes(r.run);
  routes.defaultInterface(); // avvia la lettura in sottofondo
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(routes.defaultInterface(), "en0");
  assert.equal(parseRouteGet("nessuna rotta"), null);
  assert.ok(r.calls.every((c) => !c.includes("/proc")));
});

test("Windows (simulato): processi con Get-CimInstance, comandi fissi e pid numerico", async () => {
  const r = recorder((c) => (c.includes("Name='chrome.exe'") ? "7\tC:\\Chrome\\chrome.exe \"--user-data-dir=C:\\Salotto\\chrome-profile\"\r\n8\tC:\\Chrome\\chrome.exe --type=gpu-process\r\n" : c.includes("ProcessId=7") ? "chrome.exe --user-data-dir=C:\\x\r\n" : ""));
  const p = win32Processes(r.run);
  assert.equal(p.profileLockHasPid, false);
  assert.deepEqual(await p.chromeProcesses(), [{ pid: 7, commandLine: 'C:\\Chrome\\chrome.exe "--user-data-dir=C:\\Salotto\\chrome-profile"' }]);
  assert.match((await p.commandLine(7))!, /user-data-dir/);
  assert.equal(await p.commandLine(Number.NaN), null);
  assert.ok(r.calls.every((c) => c.startsWith("powershell.exe -NoProfile -NonInteractive -Command ")));
});

const iface = (address: string) => [{ address, family: "IPv4" as const, internal: false, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: `${address}/24` }];
const routes = (def: string | null, virtual: RegExp): Routes => ({ defaultInterface: () => def, isVirtual: (n) => virtual.test(n) });

test("indirizzo del QR: interfacce virtuali ignorate, prima quella con la rotta predefinita", () => {
  // macOS: VPN (utun), AirDrop (awdl, llw), ponte (bridge0) prima di en0 nell'elenco.
  const mac = { utun3: iface("10.8.0.2"), awdl0: iface("169.254.1.1"), llw0: iface("169.254.1.2"), bridge0: iface("192.168.2.1"), en1: iface("192.168.50.10"), en0: iface("192.168.1.20") };
  assert.deepEqual(lanInfo(mac, routes("en0", DARWIN_VIRTUAL)), { ip: "192.168.1.20" });
  assert.deepEqual(lanInfo(mac, routes(null, DARWIN_VIRTUAL)), { ip: "192.168.50.10" }, "senza rotta: la prima fisica");
  assert.deepEqual(lanInfo(mac, routes("utun3", DARWIN_VIRTUAL)), { ip: "192.168.50.10" }, "la rotta su una VPN non conta");
  // Windows: Hyper-V/WSL, VMware, VirtualBox, Tailscale.
  const win = { "vEthernet (WSL)": iface("172.20.0.1"), "VMware Network Adapter VMnet8": iface("192.168.80.1"), "VirtualBox Host-Only Network": iface("192.168.56.1"), Tailscale: iface("100.64.0.5"), "Wi-Fi": iface("192.168.1.30"), Ethernet: iface("10.0.0.40") };
  assert.deepEqual(lanInfo(win, routes("Ethernet", WIN_VIRTUAL)), { ip: "10.0.0.40" });
  assert.deepEqual(lanInfo(win, routes(null, WIN_VIRTUAL)), { ip: "192.168.1.30" });
  // Linux: stesse regole di prima.
  const lin = { docker0: iface("172.17.0.1"), virbr0: iface("192.168.122.1"), wlp2s0: iface("192.168.1.40"), enp1s0: iface("192.168.1.41") };
  assert.deepEqual(lanInfo(lin, routes("enp1s0", LINUX_VIRTUAL)), { ip: "192.168.1.41" });
  assert.deepEqual(lanInfo(lin, routes(null, LINUX_VIRTUAL)), { ip: "192.168.1.40" });
  assert.equal(lanInfo(lin, routes(null, LINUX_VIRTUAL), "192.168.9.9"), null, "SALOTTO_LAN_IP che non c'è: nessun indirizzo");
  // Nomi di un sistema non scartano interfacce fisiche degli altri.
  for (const n of ["en0", "en1", "Ethernet", "Wi-Fi", "Ethernet 2", "wlp2s0", "enp1s0", "eth0"]) {
    assert.equal(DARWIN_VIRTUAL.test(n) || WIN_VIRTUAL.test(n) || LINUX_VIRTUAL.test(n), false, n);
  }
});

test("Linux: la rotta predefinita si legge da /proc/net/route come prima", () => {
  const table = "Iface\tDestination\tGateway\nenp1s0\t0000A8C0\t00000000\nwlp2s0\t00000000\t0101A8C0\n";
  assert.equal(linuxDefaultInterface(table), "wlp2s0");
  assert.equal(linuxDefaultInterface("Iface\tDestination\n"), null);
});

test("Windows (simulato): Chrome aperto sul profilo e non verificabile → nessun secondo Chrome, messaggio sulla TV", async () => {
  const data = await mkdtemp(join(tmpdir(), "salotto-win-"));
  const profile = join(data, "chrome-profile");
  await mkdir(profile);
  const real = await realpath(profile);
  const base = platform();
  let procs: Array<{ pid: number; commandLine: string }> = [{ pid: 4321, commandLine: `C:\\Chrome\\chrome.exe "--user-data-dir=${real}" --remote-debugging-port=0` }];
  usePlatform({ ...base, processes: { profileLockHasPid: false, commandLine: async () => null, isZombie: async () => false, chromeProcesses: async () => procs } });
  const mod = await import("../src/chrome.js");
  try {
    let launched = 0;
    const site = { profile, dataDir: data, tries: 1, state: { port: null }, budgetMs: 300 };
    assert.equal(await mod.ensureChrome(site, async () => void launched++, 1, 100), false);
    assert.equal(launched, 0, "non se ne apre un secondo (Windows lo passerebbe a quello aperto)");
    assert.match(mod.lastChromeError ?? "", /pid 4321/);
    assert.match(mod.lastChromeError ?? "", /Chiudi Chrome di Salotto e riavvia/);
    // Un Chrome con un altro profilo (quello di tutti i giorni) non conta: Salotto lancia il suo.
    procs = [{ pid: 99, commandLine: `C:\\Chrome\\chrome.exe "--user-data-dir=${real}-altro"` }, { pid: 98, commandLine: "C:\\Chrome\\chrome.exe" }];
    assert.equal(await mod.ensureChrome(site, async () => void launched++, 1, 100), false);
    assert.equal(launched, 1);
  } finally {
    usePlatform(base);
    await rm(data, { recursive: true, force: true });
  }
});
