import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer, type WebSocket } from "ws";
import { HOST } from "./config.js";
import { focusHome, goBack, goHome } from "./chrome.js";
import { setCursorHidden } from "./dpad.js";
import { LAUNCH_CHROME } from "./config.js";
import { readProbe, type Probe } from "./pagectx.js";
import { execute, isOrdered, isSilent, parseCommand } from "./commands.js";
import type { Context, Outgoing } from "./context.js";
import { platform } from "./platform/index.js";
import type { Button } from "./platform/types.js";
import { isLoopbackAddr } from "./network.js";
import { socketRole } from "./systemd-socket.js";
import { localPairAllowed } from "./access.js";
import { cleanName } from "./devices.js";
import { makePairing } from "./pairing.js";
import { canDo, schedule } from "./power.js";
import { SleepTimer, parseMinutes } from "./sleeptimer.js";
import { listSinks, setDefaultSink } from "./audio.js";
import { readFileSync } from "node:fs";
import { FailureLimiter, normalizeBackground } from "./settings.js";
import { ZOOMS } from "./zoomlevels.js";
import { showZoomHud } from "./zoomhud.js";
import { Opener, realResolverDeps } from "./opener.js";
import type { TldStore } from "./tlds.js";
import { registerSiteRoutes } from "./routes/sites.js";
import { registerUpdateRoutes } from "./routes/update.js";
import { Updater } from "./update.js";
import { registerBackgroundRoutes, sanitizeBackground } from "./routes/background.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = join(ROOT, "public");
const FONTS_DIR = join(ROOT, "node_modules", "@fontsource", "inter", "files");

interface Conn {
  ws: WebSocket;
  loopback: boolean;
  authed: boolean;
  ip: string;
  deviceId?: string;
  kind?: "phone" | "pc";
  /** Testo e tasti si eseguono uno dopo l'altro, nell'ordine in cui arrivano. */
  chain: Promise<void>;
  /** Pulsanti virtuali tenuti premuti (con il timer di sicurezza). */
  pressed?: Map<Button, { timer: NodeJS.Timeout; since: number; last: number }>;
}

/** Un pulsante virtuale tenuto premuto oltre questo tempo viene rilasciato da solo. */
const BUTTON_SAFETY_MS = 20_000;
/** Limite assoluto: anche un gesto attivo si rilascia dopo questo tempo. */
const BUTTON_MAX_MS = 120_000;
/** Pulsante giù e fermo da così tanto: un nuovo clic della stessa connessione vuol dire che il "su" si è perso. */
const BUTTON_STUCK_MS = 2_000;
/** Dopo l'avvio, tempo lasciato a un telefono abbinato per ricollegarsi prima di mostrare il QR. */
const QR_GRACE_MS = 6_000;

export interface Running {
  app: FastifyInstance;
  ctx: Context;
  close: () => Promise<void>;
}

export type ContextSeed = Pick<Context, "store" | "settings" | "devices" | "pairings" | "port" | "lan" | "quit" | "iconDir"> & { tlds: TldStore; opener?: Opener; updater?: Updater; /** Solo per le prove. */ pageRead?: () => Promise<Probe | null>; limiter?: FailureLimiter; /** Solo per le prove. */ buttonSafetyMs?: number; /** Solo per le prove. */ buttonMaxMs?: number; /** Solo per le prove. */ buttonStuckMs?: number; /** Solo per le prove. */ qrGraceMs?: number; globalLimiter?: FailureLimiter; /** Socket ricevuti da systemd (vedi systemd-socket.ts). */ listenFds?: number[] };

/**
 * Server HTTP + WebSocket.
 *
 * Ascolta su 127.0.0.1 e sull'IP di rete locale (mai su 0.0.0.0, per non
 * esporre le interfacce Docker o altro). Ogni rotta /api e ogni messaggio WebSocket
 * richiedono il token di un dispositivo abbinato, anche da loopback; Host e Origin
 * si controllano sempre. Il telefono ottiene il token col QR (5 minuti), il PC
 * lo ottiene da solo con le condizioni di localPairAllowed.
 */
export async function buildServer(seed: ContextSeed): Promise<Running> {
  const { port } = seed;
  let handler: ((req: any, res: any) => void) | null = null;
  const app = Fastify({
    logger: false,
    // Piccolo di proposito: le richieste normali sono poche righe di JSON. La foto di sfondo (JPEG) ha un limite suo, più alto.
    bodyLimit: 64 * 1024,
    serverFactory: (h) => {
      handler = h;
      return createServer(h);
    },
  });
  const pointer = platform().createPointer();
  const version = (() => {
    try {
      return String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version ?? "");
    } catch {
      return "";
    }
  })();
  // Timer di spegnimento: allo scadere il PC va in sospensione.
  const sleepTimer = new SleepTimer(() => schedule("suspend"), () => ctx.pushState());

  // Larghezza dello schermo: serve al telefono per tarare il cursore. Si legge quando un telefono si collega e a ogni freccia.
  let screenWidth = 1920;
  const setScreenWidth = (w: number) => {
    if (w === screenWidth) return;
    screenWidth = w;
    ctx.pushState();
  };
  const readScreen = async () => {
    const p = await (seed.pageRead ?? readProbe)();
    if (p) setScreenWidth(p.sw);
  };
  // Il cursore si nasconde dopo 3 secondi senza movimenti dal telefono.
  let cursorTimer: NodeJS.Timeout | undefined;
  const cursorMoved = () => {
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => void setCursorHidden(true), 3000);
    cursorTimer.unref();
  };
  const updater = seed.updater ?? new Updater();
  const limiter = seed.limiter ?? new FailureLimiter();
  const conns = new Set<Conn>();
  let chromeError: string | null = null;

  // --- indirizzi ammessi (Host / Origin), calcolati a ogni richiesta: l'IP di rete può cambiare
  const hosts = () => {
    const l = seed.lan();
    return new Set([`${HOST}:${port}`, `localhost:${port}`, ...(l ? [`${l.ip}:${port}`] : [])]);
  };
  const origins = () => new Set([...hosts()].map((h) => `http://${h}`));

  // --- hub WebSocket
  const send = (ws: WebSocket, msg: Outgoing) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const phones = () => [...conns].filter((c) => c.authed && c.kind === "phone");
  // Appena avviato, un telefono già abbinato ha qualche secondo per ricollegarsi prima che compaia il QR
  // (senza telefoni abbinati il QR compare subito). Finita l'attesa si manda lo stato di nuovo.
  const startedAt = Date.now();
  const qrGraceMs = seed.qrGraceMs ?? QR_GRACE_MS;
  const qrReadyAt = () => (seed.devices.phones().length > 0 ? startedAt + qrGraceMs : startedAt);
  if (qrGraceMs > 0) setTimeout(() => ctx.pushState(), qrGraceMs + 50).unref?.();
  const opener =
    seed.opener ?? new Opener(seed.store, realResolverDeps(seed.tlds), { notice: (message) => ctx.broadcast({ type: "notice", message }, "tv"), zoomed: (p) => void showZoomHud(p) }, undefined, undefined, seed.settings, undefined, true);
  const ctx: Context = {
    ...seed,
    resolve: (site) => opener.resolve(site),
    forget: (id) => opener.forget(id),
    leaveSite: () => opener.leaveSite(),
    currentSite: () => opener.current(),
    refreshZoom: () => opener.refreshZoom(),
    pageChanged: (url, fresh) => opener.pageChanged(url, fresh),
    broadcast: (msg, to) => {
      for (const c of conns) {
        if (!c.authed) continue;
        if (to === "tv" && !c.loopback) continue;
        if (to === "phones" && c.kind !== "phone") continue;
        send(c.ws, msg);
      }
    },
    pushState: () => {
      const s = seed.settings.get();
      const l = seed.lan();
      ctx.broadcast({
        type: "state",
        sites: seed.store.views(),
        phoneConnected: phones().length > 0,
        pairedPhones: seed.devices.phones().length,
        qrPrompt: Date.now() >= qrReadyAt() && seed.devices.qrPrompt(phones().length),
        settings: { sensitivity: s.sensitivity },
        screenWidth,
        currentSiteId: opener.current()?.id ?? null,
        currentZoom: opener.currentZoom(),
        zoom: { start: s.zoom.start, sites: Object.keys(s.zoom.sites).length },
        background: s.background,
        address: l ? `${l.ip}:${port}` : null,
        sleepTimer: sleepTimer.view(),
        chromeError,
      });
    },
    setChromeError: (message) => {
      chromeError = message;
      ctx.pushState();
    },
    kickDevice: (id) => {
      for (const c of conns) if (c.deviceId === id) {
        releaseButtons(c);
        c.ws.close(4401, "dispositivo rimosso");
      }
    },
    isOnline: (id) => [...conns].some((c) => c.authed && c.deviceId === id),
  };

  opener.onChanged = () => ctx.pushState();

  // --- controllo di accesso
  const PUBLIC_POST = new Set(["/api/pair", "/api/pair/local"]); // hanno controlli propri
  const globalLimiter = seed.globalLimiter ?? new FailureLimiter(40, 60_000);
  app.addHook("onRequest", async (req, reply) => {
    if (!hosts().has(req.headers.host ?? "")) return reply.code(421).send("Host non ammesso");
    const origin = req.headers.origin;
    if (origin !== undefined && !origins().has(origin)) return reply.code(403).send({ ok: false, error: "origine non ammessa" });
    const path = req.url.split("?")[0]!;
    if (!path.startsWith("/api/")) return;
    if (req.method === "POST" && PUBLIC_POST.has(path)) return;
    const ip = req.socket.remoteAddress ?? "?";
    if (limiter.blocked(ip)) return reply.code(429).send({ ok: false, error: "troppi tentativi" });
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "");
    const dev = m ? seed.devices.verify(m[1]) : null;
    if (!dev) {
      limiter.fail(ip);
      return reply.code(401).send({ ok: false, error: "non autorizzato" });
    }
    limiter.ok(ip);
    (req as FastifyRequest & { device?: { id: string; kind: string } }).device = { id: dev.id, kind: dev.kind };
    void seed.devices.touch(dev.id).catch(() => {});
  });

  // --- intestazioni di sicurezza su ogni risposta (pagine, file, API, errori)
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Cross-Origin-Resource-Policy", "same-origin");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    const path = req.url.split("?")[0]!;
    if (path.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    if (String(reply.getHeader("content-type") ?? "").startsWith("text/html")) {
      // Le pagine non si conservano: a Salotto chiuso il telefono deve dire che non risponde, non riaprire una copia
      // salvata che poi resta senza stile e script. Script e stile (no-cache) si riconvalidano a ogni apertura.
      reply.header("Cache-Control", "no-store");
      const host = req.headers.host ?? "";
      const ws = hosts().has(host) ? ` ws://${host}` : "";
      reply.header(
        "Content-Security-Policy",
        `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'${ws}; manifest-src 'self'; media-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`,
      );
    }
    return payload;
  });

  // --- file statici
  const noCache = { setHeaders: (reply: FastifyReply) => void reply.header("Cache-Control", "no-cache") };
  await app.register(fastifyStatic, { root: PUBLIC_DIR, prefix: "/", index: false, ...noCache });
  await app.register(fastifyStatic, { root: FONTS_DIR, prefix: "/fonts/", decorateReply: false, maxAge: "30d", immutable: true });
  app.get("/", (_req, reply) => reply.sendFile("app/index.html"));
  // Impostazioni complete sul PC: stessa app del telefono, a http://127.0.0.1:<porta>/app
  app.get("/app", (_req, reply) => reply.sendFile("app/index.html"));
  app.get("/app/", (_req, reply) => reply.sendFile("app/index.html"));
  app.get("/tv", (_req, reply) => reply.sendFile("tv/index.html"));
  app.get("/tv/settings", (_req, reply) => reply.sendFile("tv/settings.html"));

  // --- navigazione (anche per script locali e scorciatoia GNOME)
  const nav = (action: () => Promise<unknown>) => async (_req: FastifyRequest, reply: FastifyReply) => {
    try {
      await action();
      return { ok: true };
    } catch (e) {
      console.error(`[nav] ${(e as Error).message}`);
      return reply.code(502).send({ ok: false, error: "Chrome non risponde" });
    }
  };
  app.post("/api/nav/home", nav(async () => (opener.cancel(), opener.leaveSite(), goHome())));
  app.post("/api/nav/back", nav(async () => (opener.cancel(), goBack())));

  // Secondo avvio dell'applicazione: porta Chrome in primo piano, non apre nulla di nuovo.
  app.post("/api/focus", async (req, reply) => {
    if (!loopbackOnly(req, reply)) return;
    return nav(async () => {
      opener.cancel();
      if (LAUNCH_CHROME) await focusHome(true);
    })(req, reply);
  });

  // --- collegamento
  const loopbackOnly = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (isLoopbackAddr(req.socket.remoteAddress)) return true;
    void reply.code(403).send({ ok: false, error: "solo dal PC" });
    return false;
  };

  /** Abbinamento di un telefono: codice del QR (5 minuti, una volta sola) in cambio del token del dispositivo. */
  app.post("/api/pair", async (req, reply) => {
    const ip = req.socket.remoteAddress ?? "?";
    if (limiter.blocked(ip) || globalLimiter.blocked("*")) return reply.code(429).send({ ok: false, error: "troppi tentativi, riprova tra un minuto" });
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!seed.pairings.consume(body.code)) {
      limiter.fail(ip);
      globalLimiter.fail("*");
      return reply.code(401).send({ ok: false, error: "codice errato o scaduto" });
    }
    limiter.ok(ip);
    const { device, token } = await seed.devices.addPhone(cleanName(body.name, "Telefono"));
    ctx.broadcast({ type: "paired", name: device.name }, "tv");
    ctx.pushState();
    return { ok: true, token, id: device.id, name: device.name };
  });

  /** "Questo PC": token automatico, solo se localPairAllowed (loopback, Host, Origin). */
  app.post("/api/pair/local", async (req, reply) => {
    const facts = {
      remoteAddress: req.socket.remoteAddress,
      host: req.headers.host,
      origin: req.headers.origin,
      fetchSite: typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"] : undefined,
    };
    if (!localPairAllowed(facts, port)) return reply.code(403).send({ ok: false, error: "scansiona il QR" });
    return { ok: true, token: seed.devices.pcTokenValue() };
  });

  /** Nuovo QR (valido 5 minuti) per abbinare un telefono. */
  app.post("/api/pairing", async () => {
    const { code, expiresAt } = seed.pairings.create();
    return makePairing(seed.lan()?.ip ?? null, port, code, expiresAt);
  });
  // La TV chiude il QR: non riappare da solo finché i telefoni abbinati non cambiano.
  app.post("/api/pairing/dismiss", async () => {
    await seed.devices.dismissQr();
    ctx.pushState();
    return { ok: true };
  });

  app.get("/api/devices", async () => seed.devices.views(ctx.isOnline));
  app.delete<{ Params: { id: string } }>("/api/devices/:id", async (req, reply) => {
    const id = req.params.id;
    if (!(await seed.devices.remove(id))) return reply.code(404).send({ ok: false, error: "Dispositivo non trovato" });
    ctx.kickDevice(id);
    ctx.pushState();
    return { ok: true };
  });

  // --- sistema
  app.get("/api/system", async () => {
    const l = seed.lan();
    const [canSuspend, canPowerOff] = await Promise.all([canDo("suspend"), canDo("poweroff")]);
    return {
      ip: l?.ip ?? null,
      port,
      canSuspend,
      canPowerOff,
      version,
      sleepTimer: sleepTimer.view(),
    };
  });
  app.post("/api/system/timer", async (req, reply) => {
    const m = parseMinutes(((req.body ?? {}) as Record<string, unknown>).minutes);
    if (m === null) return reply.code(400).send({ ok: false, error: "Valori ammessi: 0, 30, 60, 90" });
    sleepTimer.set(m);
    return { ok: true, sleepTimer: sleepTimer.view() };
  });
  app.get("/api/audio", async () => {
    try {
      return { ok: true, sinks: await listSinks() };
    } catch {
      return { ok: false, sinks: [] };
    }
  });
  app.post("/api/audio/default", async (req, reply) => {
    const id = ((req.body ?? {}) as Record<string, unknown>).id;
    const ok = typeof id === "number" && (await setDefaultSink(id).catch(() => false));
    return ok ? { ok: true, sinks: await listSinks() } : reply.code(400).send({ ok: false, error: "Uscita non valida" });
  });
  const power = (action: "suspend" | "poweroff" | "quit") => async () => {
    if (action === "quit") setTimeout(() => void seed.quit(), 300);
    else schedule(action);
    return { ok: true };
  };
  app.post("/api/system/suspend", power("suspend"));
  app.post("/api/system/poweroff", power("poweroff"));
  app.post("/api/system/quit", power("quit"));

  app.get("/api/settings", async () => seed.settings.get());
  app.put("/api/settings", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.zoomStart !== undefined && !(ZOOMS as readonly unknown[]).includes(body.zoomStart)) return reply.code(400).send({ ok: false, error: "Zoom non valido" });
    let next = await seed.settings.update({ sensitivity: body.sensitivity, background: sanitizeBackground(body.background) });
    if (body.zoomStart !== undefined) {
      next = await seed.settings.setStartZoom(body.zoomStart);
      await ctx.refreshZoom();
    }
    ctx.pushState();
    return next;
  });
  /** Tutti i domini tornano al livello di partenza. */
  app.post("/api/settings/zoom-reset", async () => {
    const next = await seed.settings.resetSiteZooms();
    await ctx.refreshZoom();
    ctx.pushState();
    return next;
  });

  registerSiteRoutes(app, ctx);
  registerBackgroundRoutes(app, ctx);
  registerUpdateRoutes(app, updater);

  // --- WebSocket
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  wss.on("connection", (ws, req) => {
    const ip = req.socket.remoteAddress ?? "?";
    const conn: Conn = { ws, loopback: isLoopbackAddr(ip), authed: false, ip, chain: Promise.resolve() };
    conns.add(conn);
    const authenticate = (d: { id: string; kind: "phone" | "pc" }) => {
      conn.authed = true;
      conn.deviceId = d.id;
      conn.kind = d.kind;
      void seed.devices.touch(d.id).catch(() => {});
      ctx.pushState();
      if (d.kind === "phone") void readScreen();
      // Appena riavviati dopo un aggiornamento: la TV, quando si ricollega, dice com'è andata.
      const notice = d.kind === "pc" && conn.loopback ? updater.takeNotice() : null;
      if (notice) send(ws, { type: "notice", message: notice, ms: 12_000 });
    };
    const authTimer: NodeJS.Timeout = setTimeout(() => ws.close(4401, "nessun codice"), 4000);

    ws.on("close", () => {
      clearTimeout(authTimer);
      releaseButtons(conn);
      conns.delete(conn);
      ctx.pushState();
    });
    ws.on("message", async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!conn.authed) {
        const dev = msg.type === "auth" && !limiter.blocked(ip) ? seed.devices.verify(msg.token) : null;
        if (dev) {
          clearTimeout(authTimer);
          limiter.ok(ip);
          authenticate(dev);
        } else {
          limiter.fail(ip);
          send(ws, { type: "auth-failed" });
          ws.close(4401, "codice errato");
        }
        return;
      }
      await handle(conn, msg);
    });
  });

  /**
   * Pulsanti virtuali. Il puntatore è uno solo per tutti, quindi i pulsanti hanno proprietari:
   * `held` dice quali connessioni tengono premuto ciascun pulsante. Il "giù" parte alla prima, il "su" quando
   * l'ultima rilascia: un telefono non può rilasciare ciò che un altro sta usando. Il timer di sicurezza di
   * ogni connessione si rinnova a ogni movimento del gesto, con un limite massimo assoluto.
   */
  const held = new Map<Button, Set<Conn>>();
  const safetyMs = () => seed.buttonSafetyMs ?? BUTTON_SAFETY_MS;
  const maxMs = () => seed.buttonMaxMs ?? BUTTON_MAX_MS;
  const stuckMs = () => seed.buttonStuckMs ?? BUTTON_STUCK_MS;
  const ptr = (f: () => void) => {
    try {
      f();
    } catch {
      /* il ponte non risponde: niente da fare */
    }
  };

  function armButton(conn: Conn, b: Button): void {
    const pressed = (conn.pressed ??= new Map());
    const cur = pressed.get(b);
    const since = cur?.since ?? Date.now();
    if (cur) clearTimeout(cur.timer);
    const left = Math.max(0, since + maxMs() - Date.now());
    const timer = setTimeout(() => releaseButton(conn, b), Math.min(safetyMs(), left));
    timer.unref?.();
    pressed.set(b, { timer, since, last: Date.now() });
  }
  function pressButton(conn: Conn, b: Button): void {
    let owners = held.get(b);
    if (!owners) held.set(b, (owners = new Set()));
    const first = owners.size === 0;
    owners.add(conn);
    armButton(conn, b);
    if (first) ptr(() => pointer.down(b));
  }
  /** Rilascia il pulsante di questa connessione; il "su" vero parte solo se non lo tiene più nessuno. */
  function releaseButton(conn: Conn, b: Button): void {
    const own = conn.pressed?.get(b);
    if (own) clearTimeout(own.timer);
    conn.pressed?.delete(b);
    const owners = held.get(b);
    const had = owners?.delete(conn) ?? false;
    if (owners && owners.size > 0) return; // lo tiene ancora un altro telefono
    held.delete(b);
    if (had) ptr(() => pointer.up(b));
  }
  function releaseButtons(conn: Conn): void {
    for (const b of [...(conn.pressed?.keys() ?? [])]) releaseButton(conn, b);
  }
  /** Un movimento o uno scroll del gesto in corso rinnova i timer dei pulsanti di questa connessione. */
  function renewButtons(conn: Conn): void {
    for (const b of conn.pressed?.keys() ?? []) armButton(conn, b);
  }
  const buttonHeldByOther = (conn: Conn, b: Button): boolean => [...(held.get(b) ?? [])].some((c) => c !== conn);
  /** Il pulsante è premuto da qualcuno (anche da questa stessa connessione): un clic lo interromperebbe. */
  const buttonHeld = (b: Button): boolean => (held.get(b)?.size ?? 0) > 0;

  async function handle(conn: Conn, msg: Record<string, unknown>): Promise<void> {
    const reply = (m: Outgoing) => send(conn.ws, m);
    const cmd = parseCommand(msg);
    // Home e Indietro annullano una ricerca in corso; le frecce no.
    if (cmd?.type === "nav" && (cmd.action === "home" || cmd.action === "back")) {
      opener.cancel();
      if (cmd.action === "home") opener.leaveSite();
    }
    if (cmd) {
      const run = async () => {
        try {
          if (cmd.type === "move") cursorMoved();
          if (cmd.type === "down" || cmd.type === "up") {
            const b = cmd.button;
            if (cmd.type === "down") pressButton(conn, b);
            else if (conn.pressed?.has(b)) releaseButton(conn, b);
            else if (!buttonHeldByOther(conn, b)) ptr(() => pointer.up(b)); // nessuno lo tiene: innocuo
            reply({ type: "result", cmd: cmd.type, ok: true });
            return;
          }
          if (cmd.type === "click" || cmd.type === "dblclick") {
            // Un "su" perso col socket ancora aperto: il pulsante di QUESTA connessione è giù e fermo da 2 s.
            // Il nuovo clic lo rilascia prima (se lo tiene anche un altro telefono, il "su" vero non parte).
            const b = "button" in cmd ? cmd.button : "left";
            const own = conn.pressed?.get(b);
            if (own && Date.now() - own.last >= stuckMs()) releaseButton(conn, b);
          }
          if ((cmd.type === "click" || cmd.type === "dblclick") && buttonHeld("button" in cmd ? cmd.button : "left")) {
            reply({ type: "result", cmd: cmd.type, ok: true }); // il pulsante è già premuto (da questo o da un altro telefono): un clic interferirebbe con il trascinamento
            return;
          }
          if (cmd.type === "move" || cmd.type === "scroll") renewButtons(conn);
          const extra = await execute(cmd, pointer, {
            siteNav: () => !!opener.current()?.useSiteNav,
            onScreen: setScreenWidth,
          });
          // Frecce: si risponde solo al bordo, quando il focus non si è spostato (il telefono dà un secondo colpetto).
          if (!isSilent(cmd) || extra.edge) reply({ type: "result", cmd: cmd.type, ok: true, ...extra });
        } catch (e) {
          console.error(`[cmd] ${cmd.type}: ${(e as Error).message}`);
          reply({ type: "result", cmd: cmd.type, ok: false, message: "Comando non riuscito" });
        }
      };
      if (isOrdered(cmd)) conn.chain = conn.chain.then(run);
      else await run();
      return;
    }
    switch (msg.type) {
      case "ping":
        reply({ type: "pong" });
        return;
      case "open": {
        if (typeof msg.id !== "string") return;
        const site = seed.store.get(msg.id);
        if (!site) return;
        // L'indirizzo lo decide il server dall'id: il client non manda mai URL.
        try {
          const r = await opener.open(site);
          if (!r.ok && !r.superseded) reply({ type: "error", message: `Non trovo l'indirizzo di ${site.name}`, ...(r.detail ? { detail: r.detail } : {}) });
        } catch (e) {
          console.error(`[open] ${(e as Error).message}`);
          reply({ type: "error", message: "Non riesco ad aprire il sito" });
        }
        return;
      }
      case "zoom": {
        const dir = msg.reset === true ? "reset" : msg.dir === 1 ? 1 : msg.dir === -1 ? -1 : 0;
        if (!dir) return;
        try {
          const percent = await opener.adjustZoom(dir);
          reply({ type: "result", cmd: "zoom", ok: percent !== null, ...(percent !== null ? { percent } : { message: "Nessun sito aperto" }) });
        } catch (e) {
          console.error(`[zoom] ${(e as Error).message}`);
          reply({ type: "result", cmd: "zoom", ok: false, message: "Zoom non riuscito" });
        }
        return;
      }
      case "power": {
        const a = msg.action;
        if (a === "quit") setTimeout(() => void seed.quit(), 300);
        else if (a === "suspend" || a === "poweroff") schedule(a);
        else return;
        reply({ type: "result", cmd: "power", ok: true, action: a });
        return;
      }
      case "bg-preview": {
        // Anteprima in tempo reale sulla TV: non si salva.
        const bg = normalizeBackground(sanitizeBackground(msg.background), seed.settings.get().background);
        ctx.broadcast({ type: "bg-preview", background: bg }, "tv");
        return;
      }
      case "bg-preview-end":
        ctx.broadcast({ type: "bg-preview-end" }, "tv");
        return;
      default:
        reply({ type: "error", message: "Comando non valido" });
    }
  }

  // --- ascolto: loopback sempre, rete locale se c'è
  const servers: Server[] = [app.server];
  const onUpgrade = (req: any, socket: any, head: Buffer) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const okHost = hosts().has(req.headers.host ?? "");
    // I browser mandano sempre Origin; gli script locali no (e arrivano da loopback).
    const okOrigin = req.headers.origin === undefined ? isLoopbackAddr(req.socket.remoteAddress) : origins().has(req.headers.origin);
    if (url.pathname !== "/ws" || !okHost || !okOrigin) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  };
  app.server.on("upgrade", onUpgrade);

  // Socket ricevuti da systemd: si usano quelli (loopback e rete locale) invece di aprirne di nuovi.
  let loopServer: Server | null = null;
  let lanServer: Server | null = null;
  let lanIp: string | null = null;
  for (const fd of seed.listenFds ?? []) {
    const srv = createServer(handler!);
    srv.on("upgrade", onUpgrade);
    try {
      await new Promise<void>((resolve, reject) => {
        srv.once("error", reject);
        srv.listen({ fd }, () => resolve());
      });
    } catch (e) {
      console.error(`[server] socket di systemd (fd ${fd}) non utilizzabile: ${(e as Error).message}`);
      continue;
    }
    const addr = srv.address();
    const role = socketRole(addr, port);
    if ((role === "loopback" && !loopServer) || (role === "lan" && !lanServer)) {
      if (role === "loopback") loopServer = srv;
      else {
        lanServer = srv;
        lanIp = (addr as { address: string }).address;
      }
      servers.push(srv);
      continue;
    }
    console.error(`[server] socket di systemd rifiutato (${typeof addr === "object" && addr ? `${addr.address}:${addr.port}` : "sconosciuto"}): si ascolta solo su ${HOST} e sulla rete locale, porta ${port}`);
    srv.close();
  }
  if (loopServer) {
    await app.ready();
    console.log("[server] avviato da systemd: uso i suoi socket");
  } else await app.listen({ host: HOST, port });

  const bindLan = async () => {
    const l = seed.lan();
    if ((l?.ip ?? null) === lanIp) return;
    if (lanServer) {
      for (const c of phones()) c.ws.terminate();
      await new Promise<void>((r) => lanServer!.close(() => r()));
      lanServer = null;
    }
    lanIp = null;
    if (!l) return;
    const srv = createServer(handler!);
    srv.on("upgrade", onUpgrade);
    try {
      await new Promise<void>((resolve, reject) => {
        srv.once("error", reject);
        srv.listen(port, l.ip, () => resolve());
      });
      lanServer = srv;
      lanIp = l.ip;
      servers.push(srv);
      console.log("[server] in ascolto anche sulla rete locale");
    } catch (e) {
      console.error(`[server] non riesco ad ascoltare sulla rete locale: ${(e as Error).message}`);
    }
  };
  await bindLan();
  const lanTimer = setInterval(() => void bindLan().then(() => ctx.broadcast({ type: "pairing-changed" }, "tv")).catch(() => {}), 30_000);
  lanTimer.unref();

  return {
    app,
    ctx,
    close: async () => {
      clearInterval(lanTimer);
      sleepTimer.stop();
      clearTimeout(cursorTimer);
      for (const c of conns) c.ws.terminate();
      wss.close();
      pointer.close();
      lanServer?.close();
      loopServer?.close();
      await app.close();
    },
  };
}
