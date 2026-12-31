import type { MonitorStepPayload } from "../../api-types.js"
import { toStep, toStepPayload, type ToolCall } from "../steps.js"
import type { ChannelMessage } from "../types.js"
import { instanceJson, type OpenCodeCollectorDeps } from "./opencode.js"
import { iso, withContent } from "./shared.js"

const MAX_MESSAGES = 80

interface OpenCodePart {
  id?: string
  type?: string
  text?: string
  synthetic?: boolean
  tool?: string
  state?: {
    status?: string
    title?: string
    input?: Record<string, unknown>
    output?: string
    error?: string
    /** `output` here is what a command has printed so far; `sessionId` is the session a task started. */
    metadata?: { output?: unknown; sessionId?: unknown }
    time?: { start?: number; end?: number }
  }
}

interface OpenCodeMessage {
  info?: { id?: string; role?: string; time?: { created?: number } }
  parts?: OpenCodePart[]
}

function toolCall(workspaceId: string, part: OpenCodePart): ToolCall {
  const { state } = part
  const live = state?.metadata?.output
  const child = state?.metadata?.sessionId
  return {
    id: part.id ?? "",
    tool: part.tool ?? "",
    status: state?.status ?? "",
    title: state?.title,
    input: state?.input,
    output: state?.error ?? state?.output ?? (typeof live === "string" ? live : undefined),
    startedAt: state?.time?.start,
    endedAt: state?.time?.end,
    ...(typeof child === "string" ? { conversationId: `opencode:${workspaceId}:${child}` } : {}),
  }
}

const isTool = (part: OpenCodePart) => part.type === "tool" && Boolean(part.id)

export async function fetchOpenCodeThread(
  deps: OpenCodeCollectorDeps,
  workspaceId: string,
  sessionId: string,
): Promise<ChannelMessage[]> {
  const rows = await instanceJson<OpenCodeMessage[]>(
    deps,
    workspaceId,
    `/session/${encodeURIComponent(sessionId)}/message?limit=${MAX_MESSAGES}`,
  )
  if (!Array.isArray(rows)) return []
  return withContent(
    rows.slice(-MAX_MESSAGES).map((row, index) => ({
      id: row.info?.id ?? `${sessionId}:${index}`,
      role: row.info?.role === "user" ? ("user" as const) : ("assistant" as const),
      content: (row.parts ?? [])
        .filter((part) => part.type === "text" && !part.synthetic && part.text)
        .map((part) => part.text as string)
        .join("\n\n"),
      at: iso(row.info?.time?.created),
      steps: (row.parts ?? []).filter(isTool).map((part) => toStep(toolCall(workspaceId, part))),
    })),
  )
}

export async function fetchOpenCodeStep(
  deps: OpenCodeCollectorDeps,
  workspaceId: string,
  sessionId: string,
  messageId: string,
  stepId: string,
): Promise<MonitorStepPayload | null> {
  const message = await instanceJson<OpenCodeMessage>(
    deps,
    workspaceId,
    `/session/${encodeURIComponent(sessionId)}/message/${encodeURIComponent(messageId)}`,
  )
  const part = message?.parts?.find((candidate) => isTool(candidate) && candidate.id === stepId)
  return part ? toStepPayload(toolCall(workspaceId, part)) : null
}
