import type { FastifyInstance } from "fastify"
import type { StarGuardJwtHandler } from "../../auth/starguard-jwt"
import { getTokidappDb } from "../../lib/db"
import { requireAuth } from "./tokidapp-direct-helpers"

export function registerTokidappDirectCatalogRoutes(app: FastifyInstance, starGuardJwtHandler?: StarGuardJwtHandler) {
  // ── Models (GET — list) ─────────────────────────────────────
  app.get("/api/tokidapp/models", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth) return

    const db = getTokidappDb()
    const providers = await db.selectFrom("AiProvider")
      .select(["id", "kind", "label"])
      .where("enabled", "=", true)
      .execute()

    const providerMap = new Map(providers.map((p: { id: string; kind: string; label: string }) => [p.id, { kind: p.kind, label: p.label }]))

    const models = await db.selectFrom("AiModel")
      .select(["modelId", "name", "providerId", "capabilities", "contextWindow"])
      .where("enabled", "=", true)
      .execute()

    const enriched = models
      .filter((m: { providerId: string }) => providerMap.has(m.providerId))
      .map((m: { modelId: string; name: string; providerId: string; capabilities: string[] | null; contextWindow: number | null }) => {
        const provider = providerMap.get(m.providerId)!
        return {
          id: m.modelId,
          label: m.name,
          hint: provider.label,
          providerKind: provider.kind,
          capabilities: m.capabilities || [],
          contextWindow: m.contextWindow || null,
          reasoning: (m.capabilities || []).includes("reasoning"),
        }
      })
      .sort((a, b) => {
        const kindCmp = a.providerKind.localeCompare(b.providerKind)
        return kindCmp !== 0 ? kindCmp : a.label.localeCompare(b.label)
      })

    return { models: enriched }
  })

  // ── Deploy Status (GET) ─────────────────────────────────────
  app.get("/api/tokidapp/deploy-status", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth) return

    const query = request.query as Record<string, string>
    const sessionId = query.sessionId
    const limit = Math.min(parseInt(query.limit || "10"), 50)

    const db = getTokidappDb()
    let baseQuery = db.selectFrom("TokiDAPPDeployment")
      .orderBy("startedAt", "desc")
      .limit(limit)

    if (sessionId) {
      baseQuery = baseQuery.where("sessionId", "=", sessionId)
    } else {
      // Only show deployments for user's sessions
      const userSessionIds = await db.selectFrom("TokiDAPPSession")
        .select("id")
        .where("userId", "=", auth.userId)
        .execute()
      const sessionIds = userSessionIds.map((s) => s.id)
      if (sessionIds.length === 0) {
        return { status: "ok", deployments: [] }
      }
      baseQuery = baseQuery.where("sessionId", "in", sessionIds)
    }

    const deployments = await baseQuery.selectAll().execute()
    return { status: "ok", deployments }
  })

  // ── Workflows DAG (GET/POST) ────────────────────────────────
  app.get("/api/tokidapp/workflows/:slug/dag", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth) return

    if (auth.role !== "ADMIN" && auth.role !== "SUPER_ADMIN") {
      reply.code(403)
      return { error: "Admin access required" }
    }

    const { slug } = request.params as Record<string, string>
    const db = getTokidappDb()

    const definition = await db.selectFrom("TokiDAPPWorkflowDefinition")
      .where("slug", "=", slug)
      .selectAll()
      .executeTakeFirst()

    if (!definition) {
      reply.code(404)
      return { error: "Workflow not found" }
    }

    const steps = await db.selectFrom("TokiDAPPWorkflowStepDefinition")
      .where("workflowId", "=", definition.id)
      .where("isActive", "=", true)
      .orderBy("order", "asc")
      .selectAll()
      .execute()

    const nodes = steps.map((s) => ({
      order: s.order,
      title: s.title,
      nodeType: s.nodeType ?? "tool_exec",
      parallelGroup: s.parallelGroup ?? null,
      dependencies: s.dependencies || [],
      agentType: s.agentType ?? null,
      assistantScript: s.assistantScript ?? null,
      toolActionHint: s.toolActionHint ?? null,
    }))

    return { slug, name: definition.name, voiceProfileId: definition.voiceProfileId ?? null, nodes }
  })
}
