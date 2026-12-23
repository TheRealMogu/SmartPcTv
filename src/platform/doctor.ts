// Controlli del "doctor" che dipendono dal sistema. Solo letture: nessun comando cambia niente.
// Per ogni cosa che manca si stampa la riga esatta per sistemarla (con sudo / da amministratore quando serve:
// la lancia l'utente, mai il doctor).
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import type { Run } from "./types.js";

export type Level = "ok" | "warn" | "fail";
export interface Check {
  area: string;
  level: Level;
  detail: string;
  /** Righe da lanciare per sistemare, nell'ordine. */
  fix?: string[];
}

export interface SystemDeps {
  run: Run;
  /** Percorso del Node che fa girare il servizio (per firewall e permessi). */
  node: string;
  uid: number;
  canWrite: (path: string) => Promise<boolean>;
  /** Indirizzo attuale del PC sulla rete locale (Linux: per il confronto con il socket di systemd). */
  lanIp?: () => string | null;
}

const ok = (area: string, detail: string): Check => ({ area, level: "ok", detail });
const warn = (area: string, detail: string, fix?: string[]): Check => ({ area, level: "warn", detail, fix });
const fail = (area: string, detail: string, fix?: string[]): Check => ({ area, level: "fail", detail, fix });
const out = (run: Run, file: string, args: string[]) => run(file, args, { timeout: 8000 }).then((r) => r.stdout.trim(), () => null);

export const realCanWrite = (p: string) => access(p, constants.W_OK).then(() => true, () => false);

export const ACCESSIBILITY_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
const UDEV_RULE = `echo 'KERNEL=="uinput", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-salotto-uinput.rules`;

export async function linuxChecks(d: SystemDeps): Promise<Check[]> {
  const checks: Check[] = [];
  const unit = await out(d.run, "systemctl", ["--user", "is-active", "salotto.service"]);
  const known = await out(d.run, "systemctl", ["--user", "cat", "salotto.service"]);
  checks.push(known === null ? fail("Servizio", "salotto.service non installato", ["./install.sh"]) : unit === "active" ? ok("Servizio", "salotto.service attivo") : warn("Servizio", `salotto.service installato, stato: ${unit ?? "sconosciuto"}`, ["systemctl --user start salotto.service"]));

  checks.push(await socketCheck(d));

  const ydotool = await out(d.run, "systemctl", ["--user", "is-active", "ydotool.service"]);
  checks.push(ydotool === "active" ? ok("Input", "ydotool.service attivo") : fail("Input", "ydotool.service non attivo: il trackpad non muove il cursore", ["systemctl --user enable --now ydotool.service"]));
  checks.push((await d.canWrite("/dev/uinput")) ? ok("Permessi", "/dev/uinput scrivibile dalla sessione") : fail("Permessi", "/dev/uinput non scrivibile: ydotool non può creare il mouse virtuale", [UDEV_RULE, "sudo udevadm control --reload-rules && sudo udevadm trigger"]));

  const vol = await out(d.run, "wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]);
  checks.push(vol ? ok("Audio", `uscita predefinita: ${vol}`) : fail("Audio", "wpctl non risponde: i tasti del volume non funzionano", ["sudo apt install wireplumber"]));

  const ufw = await out(d.run, "systemctl", ["is-active", "ufw"]);
  const firewalld = await out(d.run, "systemctl", ["is-active", "firewalld"]);
  if (firewalld === "active") {
    const rules = await out(d.run, "firewall-cmd", ["--list-rich-rules"]);
    checks.push(rules === null ? warn("Firewall", "firewalld attivo, regole non leggibili senza privilegi", ["sudo firewall-cmd --list-rich-rules"]) : /port="3000"/.test(rules) ? ok("Firewall", "firewalld: regola per la porta 3000 presente") : fail("Firewall", "firewalld attivo senza regola per la porta 3000: il telefono non raggiunge il PC", ["./install.sh   (stampa la regola con la rete rilevata)"]));
  } else if (ufw === "active") {
    checks.push(warn("Firewall", "ufw attivo: le regole si leggono solo con sudo", ["sudo ufw status | grep 3000   (se non c'è nulla: ./install.sh stampa la regola)"]));
  } else checks.push(ok("Firewall", "nessun firewall attivo (ufw, firewalld)"));
  return checks;
}

/** Indirizzi di `ListenStream=` nell'unità come la vede systemd (`systemctl --user cat`). */
export function socketAddresses(unit: string): string[] {
  return [...unit.matchAll(/^\s*ListenStream\s*=\s*(\S+)\s*$/gm)].map((m) => m[1]!);
}

const REINSTALL = "./install.sh   (rileva l'indirizzo attuale e riscrive il socket)";

/** Socket di systemd (avvio dal telefono): indirizzi fissati all'installazione, da confrontare con quello di adesso. */
async function socketCheck(d: SystemDeps): Promise<Check> {
  const unit = await out(d.run, "systemctl", ["--user", "cat", "salotto.socket"]);
  if (unit === null) return warn("Avvio dal telefono", "salotto.socket non installato: con Salotto fermo, aprire l'app sul telefono non lo avvia", [REINSTALL]);
  const addrs = socketAddresses(unit);
  const hostOf = (a: string) => (a.includes(":") ? a.slice(0, a.lastIndexOf(":")) : "");
  const wide = addrs.filter((a) => !a.includes(":") || /^(0\.0\.0\.0|\[::\]|\*)$/.test(hostOf(a)));
  if (wide.length) return fail("Avvio dal telefono", `salotto.socket ascolta su tutte le interfacce (${wide.join(", ")}): Salotto non lo accetta`, [REINSTALL]);
  const lan = addrs.map(hostOf).filter((h) => h !== "127.0.0.1");
  const now = d.lanIp?.() ?? null;
  if (now && !lan.includes(now)) {
    const was = lan.length ? `ascolta su ${lan.join(", ")}` : "non ha un indirizzo di rete locale";
    return warn("Avvio dal telefono", `salotto.socket ${was}, ma ora il PC ha ${now}: con Salotto fermo, il telefono non lo avvia. Per non doverlo rifare, fissa l'indirizzo del PC sul router (prenotazione DHCP, vedi docs/INSTALLAZIONE.md)`, [REINSTALL]);
  }
  const active = await out(d.run, "systemctl", ["--user", "is-active", "salotto.socket"]);
  if (active !== "active") return warn("Avvio dal telefono", `salotto.socket non attivo (stato: ${active || "sconosciuto"})`, ["systemctl --user stop salotto.service && systemctl --user restart salotto.socket && systemctl --user start salotto.service"]);
  return ok("Avvio dal telefono", `salotto.socket attivo su ${addrs.join(", ")}`);
}

export async function darwinChecks(d: SystemDeps): Promise<Check[]> {
  const checks: Check[] = [];
  const svc = await out(d.run, "/bin/launchctl", ["print", `gui/${d.uid}/it.salotto.server`]);
  checks.push(svc === null ? fail("Servizio", "LaunchAgent it.salotto.server non caricato", ["./install.sh"]) : /state = running/.test(svc) ? ok("Servizio", "LaunchAgent attivo") : warn("Servizio", "LaunchAgent caricato ma fermo", [`launchctl kickstart gui/${d.uid}/it.salotto.server`]));

  // Accessibilità: vale per il processo che la chiede. Da terminale si legge quella del terminale, non quella del servizio.
  const trusted = await out(d.run, "/usr/bin/osascript", ["-l", "JavaScript", "-e", 'ObjC.import("ApplicationServices"); $.AXIsProcessTrusted()']);
  checks.push(trusted === "true" ? ok("Permessi", "Accessibilità concessa (a chi lancia questo controllo)") : warn("Permessi", `Accessibilità non concessa (a chi lancia questo controllo): senza, il trackpad non muove il cursore. Va data a ${d.node} (e al Terminale se avvii da lì); macOS non permette di farlo da script. Se c'era ed è sparito dopo un aggiornamento di Node, segnalalo (vedi docs/INSTALLAZIONE.md)`, [`open "${ACCESSIBILITY_URL}"`, `poi «+», Cmd+Maiusc+G, ${d.node}, Apri, e attiva l'interruttore`]));

  const vol = await out(d.run, "/usr/bin/osascript", ["-e", "get volume settings"]);
  checks.push(vol ? ok("Audio", "volume leggibile con osascript") : fail("Audio", "osascript non legge il volume"));

  const fw = "/usr/libexec/ApplicationFirewall/socketfilterfw";
  const state = await out(d.run, fw, ["--getglobalstate"]);
  if (state && /enabled|abilitat|\(State = 1\)/i.test(state)) {
    const app = await out(d.run, fw, ["--getappblocked", d.node]);
    checks.push(app && /permitted|consentit/i.test(app) ? ok("Firewall", "firewall di macOS attivo, Node consentito") : warn("Firewall", "firewall di macOS attivo: Node potrebbe non ricevere connessioni dal telefono", [`sudo ${fw} --add "${d.node}"`, `sudo ${fw} --unblockapp "${d.node}"`]));
  } else checks.push(ok("Firewall", "firewall di macOS spento"));
  return checks;
}

const PS = ["-NoProfile", "-NonInteractive", "-Command"];
export const WIN_ELEVATED = "da PowerShell come amministratore:";

export async function win32Checks(d: SystemDeps): Promise<Check[]> {
  const checks: Check[] = [];
  const task = await out(d.run, "schtasks.exe", ["/Query", "/TN", "Salotto", "/FO", "LIST"]);
  checks.push(task === null ? fail("Servizio", "attività pianificata «Salotto» assente", ["powershell -ExecutionPolicy Bypass -File .\\install.ps1"]) : ok("Servizio", "attività pianificata «Salotto» registrata"));

  const ps = await out(d.run, "powershell.exe", [...PS, "$PSVersionTable.PSVersion.Major"]);
  checks.push(ps ? ok("Input", `PowerShell ${ps} per mouse e volume`) : fail("Input", "powershell.exe non risponde: mouse e volume non funzionano"));

  const rule = await out(d.run, "powershell.exe", [...PS, "@(Get-NetFirewallRule -DisplayName 'Salotto' -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' }).Count"]);
  checks.push(rule && Number(rule) > 0 ? ok("Firewall", "regola «Salotto» attiva") : fail("Firewall", "nessuna regola «Salotto»: il telefono non raggiunge il PC", [`${WIN_ELEVATED} .\\install.ps1 stampa il blocco con la rete rilevata`]));
  const cat = await out(d.run, "powershell.exe", [...PS, "(Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -ne 'Disconnected' } | Select-Object -First 1).NetworkCategory"]);
  if (cat === "Public") checks.push(warn("Rete", "la rete attuale è «Pubblica»: la regola vale solo sulle reti private", [`${WIN_ELEVATED} Set-NetConnectionProfile -NetworkCategory Private   (solo sulla rete di casa)`]));

  // Ibernazione: «Sospendi» chiede la sospensione, ma con l'ibernazione attiva alcuni PC ibernano lo stesso.
  const hib = await out(d.run, "reg.exe", ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power", "/v", "HibernateEnabled"]);
  if (hib && /0x1\b/.test(hib)) checks.push(warn("Sospensione", "ibernazione attiva: se «Sospendi» spegne invece di sospendere, disattivala", [`${WIN_ELEVATED} powercfg /hibernate off`]));
  return checks;
}
