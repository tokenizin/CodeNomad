import type { FastifyInstance } from "fastify"
import type { ControlService } from "../../control/service.js"

export function registerControlRoutes(app: FastifyInstance, deps: { control: Pick<ControlService, "read"> }) {
  /** Mistro Control: all work going on, with its models, overlaps and sources. */
  app.get("/api/control/map", async (_request, reply) => reply.send(await deps.control.read()))
}
