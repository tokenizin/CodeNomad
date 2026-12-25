/**
 * Direct DB-backed routes for high-priority concierge endpoints.
 *
 * These routes bypass the :8548 sidecar entirely, using CodeNomad's own
 * Kysely DB connection + tokidapp-queries. Registered BEFORE the sidecar
 * proxy middleware so they take precedence.
 *
 * Routes handled here:
 *   GET    /api/tokidapp/sessions                  — list with pagination
 *   GET    /api/tokidapp/sessions/:id              — detail + counts + messages
 *   PATCH  /api/tokidapp/sessions/:id              — update title/status
 *   DELETE /api/tokidapp/sessions/:id              — hard delete
 *   POST   /api/tokidapp/sessions/purge-empty      — purge empty ACTIVE sessions
 *   POST   /api/tokidapp/sessions/:id/finalize     — end session + transcript
 *   GET    /api/tokidapp/attention                 — pending approvals/tasks
 *   POST   /api/tokidapp/messages                  — save messages
 *   GET    /api/tokidapp/messages                  — get messages by session
 */
import type { FastifyInstance } from "fastify"
import type { StarGuardJwtHandler } from "../../auth/starguard-jwt"
import { registerTokidappDirectApprovalsRoutes } from "./tokidapp-direct-approvals"
import { registerTokidappDirectCatalogRoutes } from "./tokidapp-direct-catalog"
import { registerTokidappDirectMessagesRoutes } from "./tokidapp-direct-messages"
import { registerTokidappDirectSessionsRoutes } from "./tokidapp-direct-sessions"
import { registerTokidappDirectTasksRoutes } from "./tokidapp-direct-tasks"


/** Registers every direct DB-backed tokidapp route (same order as before the split). */
export function registerTokidappDirectRoutes(app: FastifyInstance, starGuardJwtHandler?: StarGuardJwtHandler) {
  registerTokidappDirectSessionsRoutes(app, starGuardJwtHandler)
  registerTokidappDirectMessagesRoutes(app, starGuardJwtHandler)
  registerTokidappDirectTasksRoutes(app, starGuardJwtHandler)
  registerTokidappDirectApprovalsRoutes(app, starGuardJwtHandler)
  registerTokidappDirectCatalogRoutes(app, starGuardJwtHandler)
}
