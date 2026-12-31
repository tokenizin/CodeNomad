import type { MonitorStepPayload } from "../../api-types.js"
import type { ReplyPart, ReplyToolPart } from "../../local-engine/reply-parts.js"
import type { HistoryMessage } from "../../local-engine/store.js"
import { toStep, toStepPayload, type ToolCall } from "../steps.js"
import type { ChannelMessage } from "../types.js"
import type { CodeNomadCollectorDeps } from "./codenomad.js"
import { iso, withContent } from "./shared.js"

const MAX_MESSAGES = 80

type ThreadDeps = Pick<CodeNomadCollectorDeps, "runs"> & { store: Pick<CodeNomadCollectorDeps["store"], "readHistory"> }

/** The saved history, then the exchange going on now, which is saved only when it ends. */
function messagesOf(deps: ThreadDeps, sessionId: string): HistoryMessage[] {
  const history = deps.store.readHistory(sessionId)
  const live = deps.runs?.live(sessionId) ?? []
  const saved = new Set(history.map((message) => message.id))
  return [...history, ...live.filter((message) => !saved.has(message.id))].slice(-MAX_MESSAGES)
}

const toolCall = (part: ReplyToolPart): ToolCall => ({
  ...part,
  ...(part.childSessionId ? { conversationId: `codenomad:${part.childSessionId}` } : {}),
})

/** One reply holds a whole turn. It is cut where text follows a tool call, so the order it happened in is kept. */
function segments(parts: ReplyPart[]): Array<{ content: string; steps: ReplyToolPart[] }> {
  const out: Array<{ content: string; steps: ReplyToolPart[] }> = []
  for (const part of parts) {
    const last = out[out.length - 1]
    if (part.type === "tool") {
      if (last) last.steps.push(part)
      else out.push({ content: "", steps: [part] })
    } else if (!last || last.steps.length > 0) out.push({ content: part.text, steps: [] })
    else last.content += `\n\n${part.text}`
  }
  return out
}

export function fetchCodeNomadThread(deps: ThreadDeps, sessionId: string): ChannelMessage[] {
  return withContent(
    messagesOf(deps, sessionId).flatMap((message) => {
      const role = message.role === "user" ? ("user" as const) : ("assistant" as const)
      const at = iso(message.createdAt)
      if (!message.parts?.length) return [{ id: message.id, role, content: message.text, at }]
      return segments(message.parts).map(({ content, steps }, index) => ({
        id: index === 0 ? message.id : `${message.id}#${index}`,
        role,
        content,
        at,
        steps: steps.map((part) => toStep(toolCall(part))),
      }))
    }),
  )
}

export function fetchCodeNomadStep(deps: ThreadDeps, sessionId: string, messageId: string, stepId: string): MonitorStepPayload | null {
  const [id, index = "0"] = messageId.split("#")
  const parts = messagesOf(deps, sessionId).find((message) => message.id === id)?.parts ?? []
  const part = segments(parts)[Number(index)]?.steps.find((candidate) => candidate.id === stepId)
  return part ? toStepPayload(toolCall(part)) : null
}
