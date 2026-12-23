// Installatori: la prova (--dry-run) non scrive nulla, e ciò che chiede privilegi è solo stampato, mai eseguito.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onlyOn } from "./helpers.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const sh = readFileSync(join(root, "install.sh"), "utf8");
const ps = readFileSync(join(root, "install.ps1"), "utf8");

test("install.sh --dry-run: nessun file scritto, comandi solo mostrati, blocco dei privilegi a parte", { skip: onlyOn(["linux", "darwin"], "install.sh è per Linux e macOS") }, () => {
  const home = mkdtempSync(join(tmpdir(), "salotto-inst-"));
  try {
    const r = spawnSync("bash", [join(root, "install.sh"), "--dry-run", "--no-start"], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: "", XDG_DATA_HOME: "" }, encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\(prova: nessuna modifica/);
    assert.match(r.stdout, /\[prova\] .*ci --no-audit --no-fund/);
    assert.match(r.stdout, /npm run doctor/);
    assert.deepEqual(readdirSync(home), [], "la prova non crea nulla nella home");
    const u = spawnSync("bash", [join(root, "install.sh"), "--dry-run", "--uninstall"], { env: { ...process.env, HOME: home }, encoding: "utf8", timeout: 60_000 });
    assert.equal(u.status, 0, u.stderr);
    assert.deepEqual(readdirSync(home), []);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("install.sh: sudo solo dentro il blocco stampato; firewall con la rete rilevata, mai reset o disattivazione", () => {
  for (const [i, line] of sh.split(/\r?\n/).entries()) {
    const code = line.replace(/^\s*#.*$/, "");
    if (!/\bsudo\b/.test(code)) continue;
    assert.match(code, /^\s*(.*\bpriv "|.*priv "\$|echo |note )/, `riga ${i + 1}: sudo fuori dal blocco stampato: ${line.trim()}`);
  }
  assert.doesNotMatch(sh, /ufw (reset|disable)|firewall-cmd --(panic|set-default-zone)|systemctl (stop|disable) (ufw|firewalld)|socketfilterfw --setglobalstate off/);
  assert.match(sh, /ufw allow from \$subnet to any port \$PORT proto tcp/);
  assert.match(sh, /source address=\\"\$subnet\\" port port=\\"\$PORT\\"/);
  const code = sh.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.doesNotMatch(code, /curl[^\n]*\|\s*(ba)?sh/, "mai curl | bash");
  assert.match(sh, /<key>SuccessfulExit<\/key><false\/>/, "macOS: riparte solo se esce con errore");
  assert.match(sh, /Restart=on-failure/, "Linux: invariato");
  // Socket di systemd: indirizzi fissati, mai tutte le interfacce; il servizio avvia Node direttamente (riceve i socket).
  const listen = [...sh.matchAll(/ListenStream=([^\s"]+)/g)].map((m) => m[1]);
  assert.deepEqual(listen, ["127.0.0.1:$PORT", "$1:$PORT"]);
  assert.match(sh, /\[ -z "\$1" \] \|\| printf '%s\\n' "ListenStream=\$1:\$PORT"/, "senza rete locale, solo 127.0.0.1");
  assert.doesNotMatch(sh, /\$\(cat <</, "niente heredoc dentro $( ): la bash 3.2 di macOS non lo legge");
  assert.match(sh, /ExecStart=\$NODE --import tsx src\/main\.ts/);
});

test("install.ps1: amministratore solo nel blocco stampato; regola Privata con la rete rilevata; -DryRun", () => {
  assert.match(ps, /param\(\[switch\]\$DryRun, \[switch\]\$Uninstall/);
  for (const cmd of ["New-NetFirewallRule", "Remove-NetFirewallRule", "Set-NetConnectionProfile", "winget install", "powercfg"]) {
    for (const line of ps.split(/\r?\n/).filter((l) => l.includes(cmd))) assert.match(line, /\$Priv\.Add\(/, `${cmd} eseguito invece che stampato: ${line.trim()}`);
  }
  assert.match(ps, /-Profile Private/);
  assert.match(ps, /-RemoteAddress \$\(\$lan\.Subnet\)/);
  assert.doesNotMatch(ps, /Invoke-Expression|iex |DownloadString|Set-NetFirewallProfile|-Enabled False/);
  assert.match(ps, /-RunLevel Limited/, "l'attività non gira da amministratore");
  const sup = readFileSync(join(root, "scripts", "salotto-win.ps1"), "utf8");
  assert.match(sup, /if \(\$code -eq 0\) \{ exit 0 \}/, "«Esci» resta chiuso");
  assert.match(sup, /\$RestartExit = 75/);
});
