import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isLoopbackAddr } from "../network.js";
import type { Updater } from "../update.js";

/** Solo il token di "Questo PC", usato dal PC stesso: un telefono non può nemmeno guardare. */
function pcOnly(req: FastifyRequest, reply: FastifyReply): boolean {
  const kind = (req as FastifyRequest & { device?: { kind: string } }).device?.kind;
  if (kind === "pc" && isLoopbackAddr(req.socket.remoteAddress)) return true;
  void reply.code(403).send({ ok: false, error: "Si può fare solo dal PC" });
  return false;
}

export function registerUpdateRoutes(app: FastifyInstance, updater: Updater): void {
  app.get("/api/update", async (req, reply) => (pcOnly(req, reply) ? updater.state() : reply));
  app.post("/api/update/check", async (req, reply) => {
    if (!pcOnly(req, reply)) return reply;
    if (!updater.check()) return reply.code(409).send({ ok: false, error: "Aggiornamento già in corso" });
    return reply.code(202).send(updater.state());
  });
  app.post("/api/update", async (req, reply) => {
    if (!pcOnly(req, reply)) return reply;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.confirm !== true) return reply.code(400).send({ ok: false, error: "Serve la conferma" });
    const r = updater.start(body.target);
    if (r !== "ok") return reply.code(409).send({ ok: false, error: r === "busy" ? "Aggiornamento già in corso" : "Cerca di nuovo gli aggiornamenti" });
    return reply.code(202).send(updater.state());
  });
}
