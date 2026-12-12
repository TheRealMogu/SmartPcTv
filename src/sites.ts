import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { CONFIG_DIR, SITES_FILE } from "./config.js";

export interface Site {
  id: string;
  name: string;
  url: string;
  iconPath: string | null;
  order: number;
  /** Colore opaco scuro del monogramma, quando manca l'icona. */
  color?: string;
  // Dominio dinamico (fase 4, vedi SPEC 5.6)
  dynamic?: boolean;
  lastGoodUrl?: string;
  fallbackUrls?: string[];
  referencePages?: string[];
  domainPattern?: string;
  signature?: string;
  lastResolvedAt?: string;
}

/** Vista pubblica per la home: aggiunge dominio e sigla. */
export interface SiteView {
  id: string;
  name: string;
  domain: string;
  monogram: string;
  color: string;
  iconUrl: string | null;
}

const SEED: Array<Pick<Site, "name" | "url" | "color">> = [
  { name: "Disney+", url: "https://www.disneyplus.com", color: "#14316F" },
  { name: "Netflix", url: "https://www.netflix.com", color: "#4A1621" },
  { name: "Prime Video", url: "https://www.primevideo.com", color: "#0B3F4A" },
  { name: "YouTube", url: "https://www.youtube.com", color: "#2E3440" },
  { name: "RaiPlay", url: "https://www.raiplay.it", color: "#3B2257" },
  { name: "Infinity+", url: "https://www.mediasetinfinity.it", color: "#3A3F1D" },
  { name: "Paramount+", url: "https://www.paramountplus.com", color: "#4A2F17" },
  { name: "Crunchyroll", url: "https://www.crunchyroll.com", color: "#14402B" },
  { name: "Twitch", url: "https://www.twitch.tv", color: "#2A3A55" },
];

const FALLBACK_COLORS = ["#14316F", "#4A1621", "#0B3F4A", "#2E3440", "#3B2257", "#3A3F1D", "#4A2F17", "#14402B", "#2A3A55"];

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function monogramOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? [...words[0]!].slice(0, 1) : words.slice(0, 2).map((w) => [...w][0]!);
  let out = letters.join("").toUpperCase();
  // Mantiene il "+" finale (Disney+ -> D+), come nel mockup.
  if (words.length === 1 && name.trim().endsWith("+")) out += "+";
  return out;
}

export function toView(s: Site, index: number): SiteView {
  return {
    id: s.id,
    name: s.name,
    domain: domainOf(s.url),
    monogram: monogramOf(s.name),
    color: s.color ?? FALLBACK_COLORS[index % FALLBACK_COLORS.length]!,
    iconUrl: s.iconPath ? `/api/icon/${s.id}` : null,
  };
}

function isSite(x: unknown): x is Site {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.name === "string" && typeof o.url === "string" && typeof o.order === "number";
}

async function atomicWrite(file: string, data: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, "utf8");
  await rename(tmp, file);
}

export class SiteStore {
  private sites: Site[] = [];

  constructor(private readonly file: string = SITES_FILE) {}

  /** Legge il file; se manca lo crea con i siti di prova. */
  async load(): Promise<void> {
    let raw: string | null = null;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (raw === null) {
      await mkdir(CONFIG_DIR, { recursive: true });
      this.sites = SEED.map((s, i) => ({ id: randomUUID(), iconPath: null, order: i, ...s }));
      await this.save();
      return;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every(isSite)) {
      throw new Error(`${this.file}: formato non valido (atteso un elenco di siti)`);
    }
    this.sites = parsed;
  }

  async save(): Promise<void> {
    await atomicWrite(this.file, JSON.stringify(this.sites, null, 2) + "\n");
  }

  list(): Site[] {
    return [...this.sites].sort((a, b) => a.order - b.order);
  }

  get(id: string): Site | undefined {
    return this.sites.find((s) => s.id === id);
  }

  views(): SiteView[] {
    return this.list().map(toView);
  }
}
