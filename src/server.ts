import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer, type WebSocket } from "ws";
import { HOST, PORT } from "./config.js";
import { goBack, goHome, navigate } from "./chrome.js";
import type { SiteStore } from "./sites.js";
import { SILENT, execute, parseCommand } from "./commands.js";
import { Pointer } from "./input.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = join(ROOT, "public");
const FONTS_DIR = join(ROOT, "node_modules", "@fontsource", "inter", "files");

/** Host ammessi: blocca il DNS rebinding finché non c'è il token. */
const ALLOWED_HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
const isLoopback = (a?: string) => a === "127.0.0.1" || a === "::1";
const ALLOWED_ORIGINS = new Set([`http://${HOST}:${PORT}`, `http://localhost:${PORT}`]);

export async function buildServer(store: SiteStore): Promise<{ app: FastifyInstance; close: () => Promise<void> }> {
  const app = Fastify({ logger: false });
  const pointer = new Pointer();

  app.addHook("onRequest", async (req, reply) => {
    if (!ALLOWED_HOSTS.has(req.headers.host ?? "")) return reply.code(421).send("Host non ammesso");
  });

  await app.register(fastifyStatic, { root: PUBLIC_DIR, prefix: "/", index: false });
  await app.register(fastifyStatic, { root: FONTS_DIR, prefix: "/fonts/", decorateReply: false });

  app.get("/tv", (_req, reply) => reply.sendFile("tv/index.html"));
  app.get("/api/sites", async () => store.views());

  // --- Navigazione (la usa il telefono dalla fase 3) ---
  // Solo da loopback e mai da una pagina web di un altro sito (Origin).
  // Dalla fase 3 servirà anche il token.
  const nav = (action: () => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const local = isLoopback(req.socket.remoteAddress);
    const origin = req.headers.origin;
    if (!local || (origin !== undefined && !ALLOWED_ORIGINS.has(origin))) {
      return reply.code(403).send({ ok: false, error: "non ammesso" });
    }
    try {
      await action();
      return { ok: true };
    } catch (e) {
      console.error(`[nav] ${(e as Error).message}`);
      return reply.code(502).send({ ok: false, error: "Chrome non risponde" });
    }
  };
  app.post("/api/nav/home", nav(goHome));
  app.post("/api/nav/back", nav(goBack));

  // --- WebSocket: home TV (e, dalla fase 3, telefono) ---
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const clients = new Set<WebSocket>();

  const send = (ws: WebSocket, msg: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const state = () => ({ type: "state", sites: store.views(), phoneConnected: false });

  wss.on("connection", (ws) => {
    clients.add(ws);
    send(ws, state());
    ws.on("close", () => clients.delete(ws));
    ws.on("message", async (raw) => {
      let msg: { type?: string; id?: unknown };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const cmd = parseCommand(msg);
      if (cmd) {
        try {
          const extra = await execute(cmd, pointer);
          if (!SILENT.has(cmd.type)) send(ws, { type: "result", cmd: cmd.type, ok: true, ...extra });
        } catch (e) {
          console.error(`[cmd] ${cmd.type}: ${(e as Error).message}`);
          send(ws, { type: "result", cmd: cmd.type, ok: false, message: "Comando non riuscito" });
        }
        return;
      }
      if (msg.type !== "open") {
        send(ws, { type: "error", message: "Comando non valido" });
        return;
      }
      if (msg.type === "open" && typeof msg.id === "string") {
        // L'indirizzo lo decide il server dall'id: il client non manda mai URL.
        const site = store.get(msg.id);
        if (!site) return;
        try {
          await navigate(site.url);
        } catch (e) {
          console.error(`[open] ${site.name}: ${(e as Error).message}`);
          send(ws, { type: "error", message: "Non riesco ad aprire il sito" });
        }
      }
    });
  });

  app.server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const okHost = ALLOWED_HOSTS.has(req.headers.host ?? "");
    // I browser mandano sempre Origin; gli script locali no (e arrivano da loopback).
    const okOrigin = req.headers.origin === undefined ? isLoopback(req.socket.remoteAddress) : ALLOWED_ORIGINS.has(req.headers.origin);
    if (url.pathname !== "/ws" || !okHost || !okOrigin) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  await app.listen({ host: HOST, port: PORT });

  return {
    app,
    close: async () => {
      for (const ws of clients) ws.terminate();
      wss.close();
      pointer.close();
      await app.close();
    },
  };
}
