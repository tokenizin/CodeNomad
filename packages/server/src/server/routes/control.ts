import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { BusyError } from "../../control/assistant.js"
import { NoBrainError } from "../../control/brain.js"
import type { Control } from "../../control/index.js"

const AskSchema = z.object({ text: z.string().trim().min(1).max(4000) })
const AnswerSchema = z.object({ approve: z.boolean() })
const GoalSchema = z.object({ id: z.string().min(1).max(500), locale: z.string().regex(/^[A-Za-z-]{2,12}$/).optional() })

export function registerControlRoutes(app: FastifyInstance, deps: { control: Pick<Control, "read" | "mistro" | "checkGoal"> }) {
  const { control } = deps
  /** 503 says that no model answers, which the page explains. */
  const failure = (error: unknown) => {
    if (error instanceof BusyError) return { code: 409, body: { error: "busy" } }
    if (error instanceof NoBrainError) return { code: 503, body: { error: "no_model" } }
    throw error
  }

  /** Mistro Control: all work going on, with its models, overlaps and sources. */
  app.get("/api/control/map", async (_request, reply) => reply.send(await control.read()))

  /** The conversation with Mistro, and what it asks to change. */
  app.get("/api/control/mistro", async (_request, reply) => reply.send(control.mistro.state()))

  app.post("/api/control/mistro", async (request, reply) => {
    const body = AskSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: "text is required" })
    try {
      await control.mistro.ask(body.data.text)
      return reply.send(control.mistro.state())
    } catch (error) {
      const { code, body } = failure(error)
      request.log.warn({ error }, "Mistro could not answer")
      return reply.status(code).send(body)
    }
  })

  app.delete("/api/control/mistro", async (_request, reply) => {
    control.mistro.forget()
    return reply.send(control.mistro.state())
  })

  /** The only way a proposed change is made. No tool or voice command leads here. */
  app.post<{ Params: { id: string } }>("/api/control/proposals/:id", async (request, reply) => {
    const body = AnswerSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: "approve is required" })
    const result = await control.mistro.answerProposal(request.params.id, body.data.approve)
    return result ? reply.send(result) : reply.status(404).send({ error: "not_waiting" })
  })

  app.post("/api/control/goal", async (request, reply) => {
    const body = GoalSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ error: "id is required" })
    try {
      return reply.send({ goal: await control.checkGoal(body.data.id, body.data.locale) })
    } catch (error) {
      const { code, body } = failure(error)
      return reply.status(code).send(body)
    }
  })
}
