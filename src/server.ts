import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer, type WebSocket } from "ws";
import { HOST } from "./config.js";
import { focusHome, goBack, goHome } from "./chrome.js";
import { LAUNCH_CHROME } from "./config.js";
import { SILENT, execute, parseCommand } from "./commands.js";
import type { Context, Outgoing } from "./context.js";
import { Pointer } from "./input.js";
import { isLoopbackAddr, lanInfo } from "./network.js";
import { makePairing } from "./pairing.js";
import { canDo, schedule } from "./power.js";
import { FailureLimiter, normalizeBackground } from "./settings.js";
import { Opener, realResolverDeps } from "./opener.js";
import type { TldStore } from "./tlds.js";
import { registerSiteRoutes } from "./routes/sites.js";
import { registerBackgroundRoutes, sanitizeBackground } from "./routes/background.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = join(ROOT, "public");
const FONTS_DIR = join(ROOT, "node_modules", "@fontsource", "inter", "files");

interface Conn {
  ws: WebSocket;
  loopback: boolean;
  authed: boolean;
  ip: string;
  /** Testo e tasti si eseguono uno dopo l'altro, nell'ordine in cui arrivano. */
  chain: Promise<void>;
}

export interface Running {
  app: FastifyInstance;
  ctx: Context;
  close: () => Promise<void>;
}

export type ContextSeed = Pick<Context, "store" | "settings" | "auth" | "port" | "lan" | "quit" | "iconDir"> & { tlds: TldStore; opener?: Opener };

/**
 * Server HTTP + WebSocket.
 *
 * Ascolta su 127.0.0.1 e sull'IP di rete locale (mai su 0.0.0.0, per non
 * esporre le interfacce Docker o altro). Da loopback, TV e strumenti locali
 * non hanno bisogno del codice. Da ogni altro indirizzo servono il codice di
 * collegamento (5.5), l'Host giusto e, se c'è, l'Origin giusto.
 */
export async function buildServer(seed: ContextSeed): Promise<Running> {
  const { port } = seed;
  let handler: ((req: any, res: any) => void) | null = null;
  const app = Fastify({
    logger: false,
    bodyLimit: 12 * 1024 * 1024,
    serverFactory: (h) => {
      handler = h;
      return createServer(h);
    },
  });
  const pointer = new Pointer();
  const limiter = new FailureLimiter();
  const conns = new Set<Conn>();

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
  const phones = () => [...conns].filter((c) => c.authed && !c.loopback);
  const opener =
    seed.opener ?? new Opener(seed.store, realResolverDeps(seed.tlds), { notice: (message) => ctx.broadcast({ type: "notice", message }, "tv") });
  const ctx: Context = {
    ...seed,
    resolve: (site) => opener.resolve(site),
    forget: (id) => opener.forget(id),
    broadcast: (msg, to) => {
      for (const c of conns) {
        if (!c.authed) continue;
        if (to === "tv" && !c.loopback) continue;
        if (to === "phones" && c.loopback) continue;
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
        paired: s.paired,
        settings: { sensitivity: s.sensitivity },
        background: s.background,
        address: l ? `${l.ip}:${port}` : null,
      });
    },
    kickPhones: () => {
      for (const c of phones()) c.ws.close(4401, "codice cambiato");
    },
  };

  // --- controllo di accesso
  app.addHook("onRequest", async (req, reply) => {
    if (!hosts().has(req.headers.host ?? "")) return reply.code(421).send("Host non ammesso");
    const origin = req.headers.origin;
    if (origin !== undefined && !origins().has(origin)) return reply.code(403).send({ ok: false, error: "origine non ammessa" });
    if (!req.url.startsWith("/api/")) return;
    if (req.method === "GET" && req.url.startsWith("/api/icon/")) return; // le icone sono pubbliche
    const ip = req.socket.remoteAddress ?? "?";
    if (isLoopbackAddr(ip)) return;
    if (limiter.blocked(ip)) return reply.code(429).send({ ok: false, error: "troppi tentativi" });
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "");
    if (!m || !seed.auth.verify(m[1])) {
      limiter.fail(ip);
      return reply.code(401).send({ ok: false, error: "codice mancante o errato" });
    }
    limiter.ok(ip);
  });

  // --- file statici
  const noCache = { setHeaders: (reply: FastifyReply) => void reply.header("Cache-Control", "no-cache") };
  await app.register(fastifyStatic, { root: PUBLIC_DIR, prefix: "/", index: false, ...noCache });
  await app.register(fastifyStatic, { root: FONTS_DIR, prefix: "/fonts/", decorateReply: false, maxAge: "30d", immutable: true });
  app.get("/", (_req, reply) => reply.sendFile("app/index.html"));
  app.get("/tv", (_req, reply) => reply.sendFile("tv/index.html"));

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
  app.post("/api/nav/home", nav(async () => (opener.cancel(), goHome())));
  app.post("/api/nav/back", nav(async () => (opener.cancel(), goBack())));

  // Secondo avvio dell'applicazione: porta Chrome in primo piano, non apre nulla di nuovo.
  app.post("/api/focus", async (req, reply) => {
    if (!loopbackOnly(req, reply)) return;
    return nav(async () => {
      opener.cancel();
      if (LAUNCH_CHROME) await focusHome(true);
    })(req, reply);
  });

  // --- collegamento (solo dalla TV / da loopback: il codice non esce mai dal PC se non nel QR)
  const loopbackOnly = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (isLoopbackAddr(req.socket.remoteAddress)) return true;
    void reply.code(403).send({ ok: false, error: "solo dalla TV" });
    return false;
  };
  app.get("/api/pairing", async (req, reply) => {
    if (!loopbackOnly(req, reply)) return;
    return makePairing(seed.lan()?.ip ?? null, port, seed.auth.current());
  });
  app.post("/api/token/regenerate", async () => {
    await seed.auth.regenerate();
    ctx.kickPhones();
    ctx.broadcast({ type: "pairing-changed" }, "tv");
    return { ok: true };
  });

  // --- sistema
  app.get("/api/system", async () => {
    const l = seed.lan();
    const [canSuspend, canPowerOff] = await Promise.all([canDo("suspend"), canDo("poweroff")]);
    return {
      ip: l?.ip ?? null,
      mac: l?.mac ?? null,
      broadcast: l?.broadcast ?? null,
      iface: l?.iface ?? null,
      port,
      canSuspend,
      canPowerOff,
    };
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
  app.put("/api/settings", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const next = await seed.settings.update({ sensitivity: body.sensitivity, background: sanitizeBackground(body.background) });
    ctx.pushState();
    return next;
  });

  registerSiteRoutes(app, ctx);
  registerBackgroundRoutes(app, ctx);

  // --- WebSocket
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  wss.on("connection", (ws, req) => {
    const ip = req.socket.remoteAddress ?? "?";
    const conn: Conn = { ws, loopback: isLoopbackAddr(ip), authed: false, ip, chain: Promise.resolve() };
    conns.add(conn);
    const authenticate = () => {
      conn.authed = true;
      if (!conn.loopback && !seed.settings.get().paired) void seed.settings.update({ paired: true });
      ctx.pushState();
    };
    let authTimer: NodeJS.Timeout | undefined;
    if (conn.loopback) authenticate();
    else authTimer = setTimeout(() => ws.close(4401, "nessun codice"), 4000);

    ws.on("close", () => {
      clearTimeout(authTimer);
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
        if (msg.type === "auth" && !limiter.blocked(ip) && seed.auth.verify(msg.token)) {
          clearTimeout(authTimer);
          limiter.ok(ip);
          authenticate();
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

  async function handle(conn: Conn, msg: Record<string, unknown>): Promise<void> {
    const reply = (m: Outgoing) => send(conn.ws, m);
    const cmd = parseCommand(msg);
    if (cmd?.type === "nav") opener.cancel();
    if (cmd) {
      const run = async () => {
        try {
          const extra = await execute(cmd, pointer);
          if (!SILENT.has(cmd.type)) reply({ type: "result", cmd: cmd.type, ok: true, ...extra });
        } catch (e) {
          console.error(`[cmd] ${cmd.type}: ${(e as Error).message}`);
          reply({ type: "result", cmd: cmd.type, ok: false, message: "Comando non riuscito" });
        }
      };
      if (cmd.type === "text" || cmd.type === "key") conn.chain = conn.chain.then(run);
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
          if (!r.ok) reply({ type: "error", message: `Non trovo l'indirizzo di ${site.name}`, ...(r.detail ? { detail: r.detail } : {}) });
        } catch (e) {
          console.error(`[open] ${site.name}: ${(e as Error).message}`);
          reply({ type: "error", message: "Non riesco ad aprire il sito" });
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
  await app.listen({ host: HOST, port });

  let lanServer: Server | null = null;
  let lanIp: string | null = null;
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
      console.log(`[server] rete locale: http://${l.ip}:${port}/`);
    } catch (e) {
      console.error(`[server] non riesco ad ascoltare su ${l.ip}:${port}: ${(e as Error).message}`);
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
      for (const c of conns) c.ws.terminate();
      wss.close();
      pointer.close();
      lanServer?.close();
      await app.close();
    },
  };
}
