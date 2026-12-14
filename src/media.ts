// Controlli del video della scheda attiva: prima il tag <video> via DevTools, poi le scorciatoie
// da tastiera del sito come ripiego. Dopo ogni comando si guarda se qualcosa è cambiato davvero:
// se no, il controllo si segna come "non risponde" su quel sito e il telefono lo disattiva.
import { cdp, pressChar, pressKey } from "./chrome.js";

export const SPEEDS = [1, 1.25, 1.5, 2] as const;

export type MediaCmd =
  | { action: "playpause" }
  | { action: "seek"; delta: number }
  | { action: "seekto"; fraction: number }
  | { action: "fullscreen" }
  | { action: "subs" }
  | { action: "speed" }
  | { action: "next" };

export type Control = "playpause" | "seek" | "fullscreen" | "subs" | "speed" | "next";

export interface Snap {
  t: number;
  d: number;
  paused: boolean;
  rate: number;
  fs: boolean;
  subsOn: boolean;
  /** Cambia se il sito passa a un altro contenuto. */
  id: string;
}

export interface MediaDeps {
  ev: (expression: string) => Promise<unknown>;
  key: (k: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}

const realDeps: MediaDeps = {
  ev: async (expression) => {
    const r = (await cdp("Runtime.evaluate", { expression, returnByValue: true, userGesture: true })) as { result?: { value?: unknown } };
    return r.result?.value;
  },
  key: async (k) => (k.length === 1 ? pressChar(k) : pressKey(k)),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/** Il video principale: il più grande tra quelli visibili (stessa regola della lettura del contesto). */
const PICK = `(() => {
  const W = innerWidth, H = innerHeight;
  const area = (r) => Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0));
  let best = null, bestA = 0;
  for (const v of document.querySelectorAll("video")) {
    const cs = getComputedStyle(v);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const a = area(v.getBoundingClientRect());
    if (a > bestA) { best = v; bestA = a; }
  }
  return best;
})()`;

const SNAP = `(() => { const v = ${PICK}; if (!v) return null;
  const tr = [...v.textTracks].filter((t) => t.kind === "subtitles" || t.kind === "captions");
  return JSON.stringify({ t: v.currentTime || 0, d: Number.isFinite(v.duration) ? v.duration : 0, paused: v.paused, rate: v.playbackRate,
    fs: !!document.fullscreenElement, subsOn: tr.some((t) => t.mode === "showing"), id: location.href + "|" + (v.currentSrc || "") });
})()`;

/** Sulla pagina: l'azione sul tag <video>. Ritorna "ok" se l'azione era possibile. */
export function actionExpression(c: MediaCmd): string {
  const body = (() => {
    switch (c.action) {
      case "playpause":
        return `v.paused ? v.play() : v.pause(); return "ok";`;
      case "seek": {
        const d = Math.max(-600, Math.min(600, Number(c.delta) || 0));
        return `const d = v.duration; let t = v.currentTime + (${d}); if (Number.isFinite(d)) t = Math.min(d, t); v.currentTime = Math.max(0, t); return "ok";`;
      }
      case "seekto": {
        const f = Math.max(0, Math.min(1, Number(c.fraction) || 0));
        return `if (!Number.isFinite(v.duration) || v.duration <= 0) return "no"; v.currentTime = v.duration * ${f}; return "ok";`;
      }
      case "fullscreen":
        return `if (document.fullscreenElement) { document.exitFullscreen(); } else { const el = v.closest("[class*=player], [id*=player]") || v; (el.requestFullscreen || v.requestFullscreen).call(el); } return "ok";`;
      case "subs":
        return `const tr = [...v.textTracks].filter((t) => t.kind === "subtitles" || t.kind === "captions"); if (!tr.length) return "no";
          if (tr.some((t) => t.mode === "showing")) { for (const t of tr) t.mode = "disabled"; } else { tr[0].mode = "showing"; } return "ok";`;
      case "speed": {
        const list = JSON.stringify(SPEEDS);
        return `const l = ${list}; const i = l.findIndex((x) => Math.abs(x - v.playbackRate) < 0.01); v.playbackRate = l[(i + 1) % l.length]; return "ok";`;
      }
      case "next":
        return `const sel = '[aria-label*="next" i], [aria-label*="prossim" i], [title*="next" i], [title*="prossim" i], [data-uia*="next" i], .ytp-next-button';
          const b = [...document.querySelectorAll(sel)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
          if (!b) return "no"; b.click(); return "ok";`;
    }
  })();
  return `(() => { const v = ${PICK}; if (!v) return "novideo"; ${body} })()`;
}

/** Vero se l'azione ha prodotto l'effetto atteso, confrontando prima e dopo. */
export function changed(c: MediaCmd, a: Snap, b: Snap): boolean {
  switch (c.action) {
    case "playpause": return a.paused !== b.paused;
    case "seek": return Math.abs(b.t - a.t) > Math.abs(c.delta) * 0.5;
    case "seekto": return Math.abs(b.t - c.fraction * (a.d || b.d)) < Math.max(5, (a.d || b.d) * 0.02);
    case "fullscreen": return a.fs !== b.fs;
    case "subs": return a.subsOn !== b.subsOn;
    case "speed": return Math.abs(a.rate - b.rate) > 0.01;
    case "next": return a.id !== b.id || b.t + 2 < a.t;
  }
}

/** Scorciatoie da tastiera del sito, per i player che non si lasciano pilotare dal tag <video>. */
export function fallbackKeys(c: MediaCmd): string[] {
  switch (c.action) {
    case "playpause": return ["k", "Space"];
    case "seek": return [c.delta < 0 ? "j" : "l"];
    case "fullscreen": return ["f"];
    case "subs": return ["c"];
    default: return [];
  }
}

export const controlOf = (c: MediaCmd): Control => (c.action === "seekto" ? "seek" : c.action);

export interface MediaResult {
  ok: boolean;
  /** L'azione non ha avuto effetto su questo sito (nemmeno con le scorciatoie). */
  blocked?: Control;
  /** Non c'è nessun video. */
  novideo?: boolean;
}

const parse = (raw: unknown): Snap | null => {
  if (typeof raw !== "string") return null;
  try {
    const o = JSON.parse(raw);
    return { t: +o.t || 0, d: +o.d || 0, paused: !!o.paused, rate: +o.rate || 1, fs: !!o.fs, subsOn: !!o.subsOn, id: String(o.id ?? "") };
  } catch {
    return null;
  }
};

const SETTLE_MS = 250;

export async function mediaAction(c: MediaCmd, deps: MediaDeps = realDeps): Promise<MediaResult> {
  const before = parse(await deps.ev(SNAP));
  if (!before) return { ok: false, novideo: true };
  const verdict = await deps.ev(actionExpression(c));
  if (verdict === "novideo") return { ok: false, novideo: true };
  if (verdict === "ok") {
    await deps.sleep(c.action === "next" ? 900 : SETTLE_MS);
    const after = parse(await deps.ev(SNAP));
    if (after && changed(c, before, after)) return { ok: true };
  }
  // Il tag <video> non ha reagito (o non c'è il controllo): scorciatoie del sito, una per volta.
  let base = before;
  for (const k of fallbackKeys(c)) {
    await deps.key(k);
    await deps.sleep(SETTLE_MS + 150);
    const after = parse(await deps.ev(SNAP));
    if (after && changed(c, base, after)) return { ok: true };
    if (after) base = after;
  }
  return { ok: false, blocked: controlOf(c) };
}
