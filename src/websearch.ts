import { safeFetch } from "./net-safe.js";

/** Pagina HTML pubblica di DuckDuckGo; sostituibile con SALOTTO_SEARCH_URL (usa {q}). */
const TEMPLATE = process.env.SALOTTO_SEARCH_URL ?? "https://html.duckduckgo.com/html/?q={q}";

/** Estrae i nomi di dominio dai risultati. Pura, per i test. */
export function hostsFromResults(html: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    try {
      const h = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
      if (!seen.has(h)) {
        seen.add(h);
        out.push(h);
      }
    } catch {
      /* non è un indirizzo */
    }
  };
  for (const m of html.matchAll(/uddg=([^&"'\s]+)/g)) add(decodeURIComponent(m[1]!));
  for (const m of html.matchAll(/https?:\/\/[^\s"'<>\\)]+/g)) add(m[0]);
  return out;
}

/** Fragile per natura: qualunque errore dà un elenco vuoto. */
export async function webSearch(query: string, signal?: AbortSignal): Promise<string[]> {
  try {
    const r = await safeFetch(TEMPLATE.replace("{q}", encodeURIComponent(query)), { timeoutMs: 4000, maxBytes: 600 * 1024, signal });
    if (r.status >= 400) return [];
    return hostsFromResults(r.body.toString("utf8"));
  } catch {
    return [];
  }
}
