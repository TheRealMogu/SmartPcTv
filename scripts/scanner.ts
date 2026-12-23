// Scanner di dati di rete e domini non ammessi. Lo usano sia la prova sui file tracciati (test/secrets.test.ts)
// sia lo script sulla storia (scripts/scansione-storia.ts): stesse regole, stessi elenchi.
import { isIPv6 } from "node:net";

/** File che contengono gli schemi di ricerca e gli esempi: non si scansionano. */
export const SELF = ["test/secrets.test.ts", "scripts/scanner.ts"];

// Dati finti ammessi nelle prove: file → valori esatti. Tutto il resto, anche in test/, è un problema.
// Sono tutti vettori di prova per i controlli "indirizzo privato" (reti d'esempio, non quelle dell'utente) e i prefissi in network.ts.
export const ALLOW: Record<string, string[]> = {
  "src/network.ts": ["fc00::", "fe80::"],
  // fc00::/fe80:: sono prefissi citati; 192.168.1.1 era un valore d'esempio citato in una vecchia riga della tabella (storia, già tolto).
  "docs/SICUREZZA.md": ["fc00::", "fe80::", "192.168.1.1"],
  "test/discovery.test.ts": ["10.0.0.5", "fd00::1", "fe80::1"],
  // I soli vettori della prova sulla storia (il file si scansiona come gli altri): IP, dominio e token inventati.
  "test/history-scan.test.ts": ["192.168.7.20", "192.168.7.21", "casa-mia.duckdns.org", "FINTOapiKeyDiProva0123456789", "FINTOtokenDiProva0123456789x", "FINTOsegretoDiProva012345678"],
  // Interfacce inventate per la scelta dell'indirizzo del QR su macOS, Windows e Linux simulati.
  "test/doctor.test.ts": ["10.0.0.1", "10.0.0.0", "10.0.0.2"],
  "test/systemd-socket.test.ts": ["10.0.0.1", "169.254.0.1"],
  "test/porting.test.ts": ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6", "10.0.0.9", "172.16.0.2", "172.16.0.3", "172.16.0.4", "172.16.0.5", "172.16.0.6", "172.16.0.7", "172.16.0.8", "169.254.0.1", "169.254.0.2", "100.64.0.1"],
  "test/security.test.ts": ["100.64.0.1", "169.254.169.254", "10.0.0.1", "10.0.0.5", "10.0.0.7", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1"],
};

// Storia (scripts/scansione-storia.ts): riscontri già controllati, in commit che non si riscrivono.
/** Un commit già controllato: i valori trovati lì, in quel file, sono innocui. Si esclude solo quella combinazione. */
export interface KnownCommit {
  /** Hash completo (si confronta per prefisso con quello abbreviato del log). */
  commit: string;
  file: string;
  values: string[];
  why: string;
}

/**
 * Riscontri noti e innocui. La storia non si riscrive: questi restano e si dichiarano qui, uno per uno.
 * Lo stesso valore in un altro commit o in un altro file è ancora un riscontro.
 */
export const KNOWN: KnownCommit[] = [
  {
    commit: "70848fdc3f20c39c6611dafa66d3a192f1d700aa",
    file: "test/porting.test.ts",
    values: ["10.8.0.2", "192.168.2.1", "192.168.50.10", "192.168.1.20", "169.254.1.1", "169.254.1.2", "172.20.0.1", "192.168.80.1", "192.168.56.1", "192.168.1.30", "10.0.0.40", "100.64.0.5", "172.17.0.1", "192.168.122.1", "192.168.1.40", "192.168.1.41", "192.168.9.9"],
    why: "Porting, fase B: interfacce inventate per la scelta dell'indirizzo del QR (VPN, Docker, VM, CGNAT). Non sono indirizzi di nessuna rete vera; nel commit successivo (fe297fd) sostituiti con indirizzi dichiarati in scanner.ts.",
  },
];

export const isLocalV6 = (a: string): boolean => {
  if (!isIPv6(a)) return false;
  const first = parseInt(a.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 /* fc00::/7 */ || (first & 0xffc0) === 0xfe80 /* fe80::/10 */;
};

const SECRET_RE = /(?:token|secret|password|passwd|bearer|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?([A-Za-z0-9_-]{24,})(?![A-Za-z0-9_(-])/gi;

/** Cerca dati di rete veri in un testo. Ritorna le righe-problema. */
export function scan(file: string, t: string): string[] {
  const macOk = /^(00:00:00:00:00:00|aa:bb:cc:dd:ee:ff|ff:ff:ff:ff:ff:ff)$/i;
  const allowed = new Set(ALLOW[file] ?? []);
  const out: string[] = [];
  for (const m of t.matchAll(/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi)) if (!macOk.test(m[0]) && !allowed.has(m[0])) out.push(`${file}: MAC ${m[0]}`);
  for (const m of t.matchAll(/\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g)) if (!allowed.has(m[0])) out.push(`${file}: IP ${m[0]}`);
  // Altri intervalli non pubblici: link-local 169.254.0.0/16 e CGNAT 100.64.0.0/10
  for (const m of t.matchAll(/\b(?:169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}\b/g)) if (!allowed.has(m[0])) out.push(`${file}: IP ${m[0]}`);
  // IPv6 locali (ULA fc00::/7 e link-local fe80::/10; ::1 e :: non dicono nulla della rete di casa)
  for (const m of t.matchAll(/(?<![0-9a-z:.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-z:])/gi)) if (isLocalV6(m[0]) && !allowed.has(m[0])) out.push(`${file}: IPv6 ${m[0]}`);
  // Segreti: token/secret/password/apiKey/api_key/access_key seguiti da un valore lungo, con o senza virgolette.
  for (const m of t.matchAll(SECRET_RE)) if (!allowed.has(m[1]!)) out.push(`${file}: ${m[0].slice(0, 20)}…`);
  return out;
}

// --- domini. Solo questi possono comparire in un indirizzo http(s) nei file tracciati.
/** Le nove tile iniziali (src/sites.ts): servizi pubblici comuni. */
export const TILE_DOMAINS = ["www.disneyplus.com", "www.netflix.com", "www.primevideo.com", "www.youtube.com", "www.raiplay.it", "www.mediasetinfinity.it", "www.paramountplus.com", "www.crunchyroll.com", "www.twitch.tv"];
/** Infrastruttura pubblica citata da codice, pagine e documenti (registri, font, spazi dei nomi, badge, ricerca). */
const INFRA_DOMAINS = ["registry.npmjs.org", "github.com", "fonts.googleapis.com", "fonts.gstatic.com", "opencollective.com", "www.w3.org", "img.shields.io", "data.iana.org", "html.duckduckgo.com", "localhost", "127.0.0.1",
  // Fonti ufficiali citate dagli installatori: il pacchetto .deb di Chrome (blocco sudo stampato) e Homebrew.
  "dl.google.com", "brew.sh"];
/** www.apple.com è ammesso solo come DTD nella riga DOCTYPE di un plist (install.sh, install-macos.sh), mai altrove. */
const PLIST_DOCTYPE = /^\s*<!DOCTYPE plist PUBLIC "-\/\/Apple\/\/DTD PLIST 1\.0\/\/EN" "https?:\/\/www\.apple\.com\/DTDs\/PropertyList-1\.0\.dtd">\s*$/;
/** Nomi inventati dalle prove (nessuno è un dominio dell'utente). Aggiungerne uno è una scelta esplicita. */
const FAKE_DOMAINS = ["miosito.tv", "miosito.xyz", "miosito.cc", "miosito.net", "miosito.to", "miosito.pw", "miosito.com", "www.miosito.co.uk", "tv.miosito.net", "a.it", "s.it", "x.it", "d.com", "d.net", "clone.biz", "clone.com", "altro.com", "altronome.org", "sito.it", "nuovo.it", "vecchio.tv", "sito-di-prova.it", "example.com", "example.it", "esempio.it"];
/** Domini riservati agli esempi e alle prove (RFC 2606): `.example`, `.test`, e le forme `*.example.it`, `*.esempio`. */
const isPlaceholder = (h: string) => /(^|\.)example(\.[a-z]{2,3})?$/.test(h) || /(^|\.)(esempio|test)$/.test(h);
const KNOWN_DOMAINS = new Set([...TILE_DOMAINS, ...INFRA_DOMAINS, ...FAKE_DOMAINS]);

/**
 * Host (solo nomi con un punto e un'estensione) degli indirizzi http(s) in un testo che non sono ammessi.
 * Lo schema si riconosce in qualunque forma di maiuscole (HTTP://, Https://). Si lavora riga per riga.
 */
export function foreignDomains(file: string, t: string): string[] {
  const out: string[] = [];
  const allowed = new Set(ALLOW[file] ?? []);
  for (const line of t.split("\n")) {
    for (const m of line.matchAll(/https?:\/\/(?:[^\s/@"'`<>]*@)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/gi)) {
      const h = m[1]!.toLowerCase();
      if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) { if (h !== "127.0.0.1" && !allowed.has(h)) out.push(`${file}: IP ${h}`); continue; }
      if (h === "www.apple.com" && PLIST_DOCTYPE.test(line.replace(/^\+/, ""))) continue;
      if (!KNOWN_DOMAINS.has(h) && !isPlaceholder(h) && !allowed.has(h)) out.push(`${file}: dominio ${h}`);
    }
  }
  return out;
}

