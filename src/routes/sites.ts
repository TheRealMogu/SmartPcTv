import type { FastifyInstance } from "fastify";
import type { Context } from "../context.js";

/** Fase 3: sola lettura. La gestione completa arriva con la fase 4. */
export function registerSiteRoutes(app: FastifyInstance, ctx: Context): void {
  app.get("/api/sites", async () => ctx.store.views());
}
