import type { FastifyInstance } from "fastify"
import type { StarGuardJwtHandler } from "../../auth/starguard-jwt"
import { deleteSession, finalizeSession, purgeEmptySessions, updateSession } from "../../lib/tokidapp-queries"
import { getTokidappDb } from "../../lib/db"
import { requireAuth } from "./tokidapp-direct-helpers"

export function registerTokidappDirectSessionsRoutes(app: FastifyInstance, starGuardJwtHandler?: StarGuardJwtHandler) {

  // ── Sessions list ──────────────────────────────────────────
  app.get("/api/tokidapp/sessions", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth || typeof auth !== "object") return auth
    const userId = auth.userId

    const query = request.query as Record<string, string>
    const limit = Math.min(parseInt(query.limit || "50"), 200)
    const offset = parseInt(query.offset || "0")
    const includeEmpty = query.includeEmpty === "1"
    const includeArchived = query.includeArchived === "1"
    const emptyOnly = query.emptyOnly === "1"

    const db = getTokidappDb()

    // Build where clause dynamically
    let baseQuery = db.selectFrom("TokiDAPPSession").where("userId", "=", userId)
    if (!includeArchived) {
      baseQuery = baseQuery.where("status", "=", "ACTIVE")
    }

    const sessions = await baseQuery
      .orderBy("createdAt", "desc")
      .limit(Math.min(offset + limit + 50, 250))
      .selectAll()
      .execute()

    const total = await db.selectFrom("TokiDAPPSession")
      .select(db.fn.countAll<number>().as("count"))
      .where("userId", "=", userId)
      .executeTakeFirst()

    // Enrich with counts
    const sessionsWithCounts = await Promise.all(
      sessions.map(async (s) => {
        const msgCount = await db.selectFrom("TokiDAPPMessage")
          .select(db.fn.countAll<number>().as("count"))
          .where("sessionId", "=", s.id)
          .executeTakeFirst()
        const recCount = await db.selectFrom("TokiDAPPAudioRecording")
          .select(db.fn.countAll<number>().as("count"))
          .where("sessionId", "=", s.id)
          .executeTakeFirst()
        const taskCount = await db.selectFrom("TokiDAPPTask")
          .select(db.fn.countAll<number>().as("count"))
          .where("sessionId", "=", s.id)
          .executeTakeFirst()
        const pendingTasks = await db.selectFrom("TokiDAPPTask")
          .select("status")
          .where("sessionId", "=", s.id)
          .execute()
        const pendingTaskCount = pendingTasks.filter((t) =>
          ["PENDING", "ASSIGNED", "IN_PROGRESS"].includes(String(t.status || "").toUpperCase())
        ).length
        const lastMsg = await db.selectFrom("TokiDAPPMessage")
          .select("createdAt")
          .where("sessionId", "=", s.id)
          .orderBy("createdAt", "desc")
          .limit(1)
          .executeTakeFirst()
        const lastActivityAt = lastMsg?.createdAt || s.updatedAt

        return {
          ...s,
          lastActivityAt,
          pendingTaskCount,
          attentionNeeded: pendingTaskCount > 0,
          _count: {
            messages: msgCount?.count ?? 0,
            audioRecordings: recCount?.count ?? 0,
            tasks: taskCount?.count ?? 0,
          },
        }
      })
    )

    // Filter
    const isEmpty = (s: typeof sessionsWithCounts[0]) =>
      s._count.messages === 0 && s._count.audioRecordings === 0 && s._count.tasks === 0 && !s.title

    let filtered = sessionsWithCounts
    if (emptyOnly) {
      filtered = sessionsWithCounts.filter(isEmpty)
    } else if (!includeEmpty) {
      filtered = sessionsWithCounts.filter((s) => !isEmpty(s))
    }

    const page = filtered.slice(offset, offset + limit)

    // Add summary
    const sessionsWithSummary = await Promise.all(
      page.map(async (s) => {
        const firstUserMsg = await db.selectFrom("TokiDAPPMessage")
          .select("content")
          .where("sessionId", "=", s.id)
          .where("role", "=", "USER")
          .orderBy("createdAt", "asc")
          .limit(1)
          .executeTakeFirst()
        return {
          id: s.id,
          userId: s.userId,
          status: s.status,
          title: s.title,
          summary: firstUserMsg ? firstUserMsg.content.slice(0, 200) : null,
          startedAt: s.createdAt,
          endedAt: s.endedAt,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          lastActivityAt: s.lastActivityAt,
          pendingTaskCount: s.pendingTaskCount,
          attentionNeeded: s.attentionNeeded,
          empty: isEmpty(s),
          _count: s._count,
        }
      })
    )

    const emptyCount = sessionsWithCounts.filter(isEmpty).length

    return {
      sessions: sessionsWithSummary,
      total: filtered.length,
      unfilteredTotal: total?.count ?? 0,
      emptyCount,
      limit,
      offset,
    }
  })

  // ── Session detail ─────────────────────────────────────────
  app.get("/api/tokidapp/sessions/:id", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth || typeof auth !== "object") return auth
    const { id } = request.params as Record<string, string>

    const db = getTokidappDb()
    const session = await db.selectFrom("TokiDAPPSession")
      .where("id", "=", id)
      .selectAll()
      .executeTakeFirst()

    if (!session) {
      reply.code(404)
      return { error: "Session not found" }
    }

    // Ownership check
    if (session.userId !== auth.userId && auth.role !== "ADMIN" && auth.role !== "SUPER_ADMIN") {
      reply.code(403)
      return { error: "Forbidden" }
    }

    // Get counts
    const [msgCount, recCount, taskCount, workspaceCount, messages] = await Promise.all([
      db.selectFrom("TokiDAPPMessage").select(db.fn.countAll<number>().as("count")).where("sessionId", "=", id).executeTakeFirst(),
      db.selectFrom("TokiDAPPAudioRecording").select(db.fn.countAll<number>().as("count")).where("sessionId", "=", id).executeTakeFirst(),
      db.selectFrom("TokiDAPPTask").select(db.fn.countAll<number>().as("count")).where("sessionId", "=", id).executeTakeFirst(),
      db.selectFrom("TokiDAPPWorkspace").select(db.fn.countAll<number>().as("count")).where("sessionId", "=", id).executeTakeFirst(),
      db.selectFrom("TokiDAPPMessage").where("sessionId", "=", id).orderBy("createdAt", "asc").limit(1000).selectAll().execute(),
    ])

    return {
      ...session,
      messageCount: msgCount?.count ?? 0,
      recordingCount: recCount?.count ?? 0,
      taskCount: taskCount?.count ?? 0,
      workspaceCount: workspaceCount?.count ?? 0,
      messages,
    }
  })

  // ── Session update ─────────────────────────────────────────
  app.patch("/api/tokidapp/sessions/:id", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth || typeof auth !== "object") return auth
    const { id } = request.params as Record<string, string>
    const body = (request.body ?? {}) as Record<string, unknown>

    const db = getTokidappDb()
    const session = await db.selectFrom("TokiDAPPSession").select("userId").where("id", "=", id).executeTakeFirst()
    if (!session) {
      reply.code(404)
      return { error: "Session not found" }
    }
    if (session.userId !== auth.userId && auth.role !== "ADMIN" && auth.role !== "SUPER_ADMIN") {
      reply.code(403)
      return { error: "Forbidden" }
    }

    const data: Record<string, unknown> = { updatedAt: new Date() }
    if (typeof body.title === "string") data.title = body.title
    if (typeof body.status === "string") data.status = body.status

    await updateSession(id, data)
    return { ok: true }
  })

  // ── Session delete ─────────────────────────────────────────
  app.delete("/api/tokidapp/sessions/:id", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth || typeof auth !== "object") return auth
    const { id } = request.params as Record<string, string>

    const db = getTokidappDb()
    const session = await db.selectFrom("TokiDAPPSession").select("userId").where("id", "=", id).executeTakeFirst()
    if (!session) {
      reply.code(404)
      return { error: "Session not found" }
    }
    if (session.userId !== auth.userId && auth.role !== "ADMIN" && auth.role !== "SUPER_ADMIN") {
      reply.code(403)
      return { error: "Forbidden" }
    }

    const success = await deleteSession(id)
    if (!success) {
      reply.code(500)
      return { error: "Failed to delete session" }
    }
    return { ok: true }
  })

  // ── Purge empty sessions ───────────────────────────────────
  app.post("/api/tokidapp/sessions/purge-empty", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth || typeof auth !== "object") return auth
    const body = (request.body ?? {}) as Record<string, unknown>
    const ids = Array.isArray(body.ids) ? body.ids as string[] : undefined

    const emptied = await purgeEmptySessions(auth.userId, ids)
    return { purged: emptied, count: emptied.length }
  })

  // ── Session finalize ───────────────────────────────────────
  app.post("/api/tokidapp/sessions/:id/finalize", async (request, reply) => {
    const auth = await requireAuth(request, reply, starGuardJwtHandler)
    if (!auth || typeof auth !== "object") return auth
    const { id } = request.params as Record<string, string>

    const db = getTokidappDb()
    const session = await db.selectFrom("TokiDAPPSession").select(["userId", "endedAt"]).where("id", "=", id).executeTakeFirst()
    if (!session) {
      reply.code(404)
      return { error: "Session not found" }
    }
    if (session.userId !== auth.userId && auth.role !== "ADMIN" && auth.role !== "SUPER_ADMIN") {
      reply.code(403)
      return { error: "Forbidden" }
    }

    // Idempotent
    if (session.endedAt) {
      return { alreadyFinalized: true, endedAt: session.endedAt }
    }

    const result = await finalizeSession(id)
    if (!result) {
      reply.code(500)
      return { error: "Failed to finalize" }
    }

    return { ok: true, endedAt: result.endedAt, transcriptLength: result.transcript.length }
  })

}
