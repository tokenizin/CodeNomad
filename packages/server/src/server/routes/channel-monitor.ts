import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { ChannelMonitorService } from "../../monitor/service.js"
import type { ChannelConversation } from "../../monitor/types.js"

const InboxIdSchema = z.string().min(1).max(500)
/** One answer, of the kind the request takes. */
const AnswerSchema = z.union([
  z.object({ id: InboxIdSchema, reply: z.enum(["once", "always", "reject"]), message: z.string().max(2000).optional() }).strict(),
  z.object({ id: InboxIdSchema, answers: z.array(z.array(z.string().max(2000)).max(50)).min(1).max(50) }).strict(),
  z.object({ id: InboxIdSchema, dismissed: z.literal(true) }).strict(),
])

export interface ChannelMonitorRouteDeps {
  channelMonitor: ChannelMonitorService
}

export function registerChannelMonitorRoutes(app: FastifyInstance, deps: ChannelMonitorRouteDeps) {
  app.get("/api/monitor/channels", async (_request, reply) => {
    const snapshot = deps.channelMonitor.getSnapshot()
    if (!snapshot.updatedAt) {
      await deps.channelMonitor.refresh()
    }
    const fresh = deps.channelMonitor.getSnapshot()
    return reply.send({
      channels: fresh.channels,
      updatedAt: fresh.updatedAt,
    })
  })

  app.get("/api/monitor/conversations", async (_request, reply) => {
    const snapshot = deps.channelMonitor.getSnapshot()
    if (!snapshot.updatedAt) {
      await deps.channelMonitor.refresh()
    }
    const fresh = deps.channelMonitor.getSnapshot()
    return reply.send({
      channels: fresh.channels,
      conversations: fresh.conversations,
      alerts: fresh.alerts,
      inbox: fresh.inbox,
      updatedAt: fresh.updatedAt,
    })
  })

  app.get<{ Querystring: { source?: string; channel?: string; peerId?: string; id?: string } }>(
    "/api/monitor/conversations/thread",
    async (request, reply) => {
      const snapshot = deps.channelMonitor.getSnapshot()
      const id = request.query.id?.trim()
      let conversation: ChannelConversation | undefined

      if (id) {
        conversation = snapshot.conversations.find((row) => row.id === id)
      } else if (request.query.source && request.query.peerId) {
        const source = request.query.source as ChannelConversation["source"]
        const channel = request.query.channel ?? (source === "wa" ? "whatsapp" : request.query.channel ?? "unknown")
        conversation = snapshot.conversations.find(
          (row) => row.source === source && row.channel === channel && row.peerId === request.query.peerId,
        )
      }

      if (!conversation) {
        return reply.status(404).send({ error: "conversation_not_found" })
      }

      const messages = await deps.channelMonitor.loadThread(conversation)
      return reply.send({ conversation, messages })
    },
  )

  /** One tool call of a thread, in full. */
  app.get<{ Querystring: { id?: string; message?: string; step?: string } }>("/api/monitor/conversations/step", async (request, reply) => {
    const { id, message, step } = request.query
    if (!id || !message || !step) return reply.status(400).send({ error: "id, message and step are required" })
    const conversation = deps.channelMonitor.getSnapshot().conversations.find((row) => row.id === id)
    const payload = conversation && (await deps.channelMonitor.loadStep(conversation, message, step))
    return payload ? reply.send(payload) : reply.status(404).send({ error: "step_not_found" })
  })

  /** What an inbox row asks, for the person who opens it. */
  app.get<{ Querystring: { id?: string } }>("/api/monitor/requests", async (request, reply) => {
    const id = InboxIdSchema.safeParse(request.query.id)
    if (!id.success) return reply.status(400).send({ error: "id is required" })
    const payload = await deps.channelMonitor.readRequest(id.data)
    return payload ? reply.send(payload) : reply.status(404).send({ error: "request_not_found" })
  })

  app.post("/api/monitor/requests/answer", async (request, reply) => {
    const parsed = AnswerSchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.status(400).send({ error: "id and one answer are required" })
    const { id, ...answer } = parsed.data
    const result = await deps.channelMonitor.answerRequest(id, answer)
    if (result === "answered") return reply.send({ answered: true })
    const status = result === "gone" ? 409 : result === "mismatch" ? 400 : 502
    return reply.status(status).send({ error: `request_${result}` })
  })

  app.post("/api/monitor/refresh", async (_request, reply) => {
    const snapshot = await deps.channelMonitor.refresh()
    return reply.send(snapshot)
  })
}