/** The requests behind the inbox rows: what is asked, read only when a person opens one, and their answer. */
import type { MonitorRequestPayload } from "../api-types.js"
import type { PendingAsk } from "../local-engine/pending-asks.js"
import { inboxFrom, openCodeInbox } from "./collectors/inbox.js"
import type { OpenCodeCollectorDeps } from "./collectors/opencode.js"
import type { OpenCodeAsks } from "./opencode-asks.js"
import { answerOpenCodeRequest, readOpenCodeRequest } from "./opencode-requests.js"

export type MonitorAnswer =
  | { reply: "once" | "always" | "reject"; message?: string }
  | { answers: string[][] }
  | { dismissed: true }

/** `gone`: nothing waits for this answer any more. `mismatch`: a permission got a question's answer, or the reverse. */
export type AnswerResult = "answered" | "gone" | "mismatch" | "failed"

/** The local engine's side of the inbox. */
export interface LocalAsks {
  list: () => PendingAsk[]
  /** The agent's own event, with what it asks. */
  read: (sessionKey: string, requestId: string) => Record<string, unknown> | undefined
  /** False when the run is over. */
  answer: (sessionKey: string, requestId: string, answer: Exclude<MonitorAnswer, { reply: string }> | { reply: "once" | "always" | "reject" }) => boolean
  onChange: (listener: () => void) => () => void
}

export interface RequestDeps {
  local?: LocalAsks
  opencode?: OpenCodeCollectorDeps
  openCodeAsks: OpenCodeAsks
}

const findLocal = (deps: RequestDeps, id: string) => deps.local?.list().find((ask) => inboxFrom([ask])[0]?.id === id)
const findOpenCode = (deps: RequestDeps, id: string) => deps.openCodeAsks.list().find((ask) => openCodeInbox([ask])[0]?.id === id)

/** What an inbox row asks, or null when it is no longer waiting or cannot be read. */
export async function readRequest(deps: RequestDeps, id: string): Promise<MonitorRequestPayload | null> {
  const local = findLocal(deps, id)
  if (local) {
    const event = deps.local?.read(local.sessionKey, local.requestId)
    if (!event) return null
    const { permission, patterns, always, questions } = event
    const asked = local.kind === "permission" ? { permission, patterns, always } : { questions }
    return { id, kind: local.kind, request: { id: local.requestId, sessionID: local.sessionKey, ...asked } }
  }
  const ask = findOpenCode(deps, id)
  if (!ask || !deps.opencode) return null
  const request = await readOpenCodeRequest(deps.opencode, ask)
  return request ? { id, kind: ask.kind, request } : null
}

export async function answerRequest(deps: RequestDeps, id: string, answer: MonitorAnswer): Promise<AnswerResult> {
  const kind = "reply" in answer ? "permission" : "question"
  const local = findLocal(deps, id)
  if (local) {
    if (local.kind !== kind) return "mismatch"
    const given = "reply" in answer ? { reply: answer.reply } : answer
    return deps.local?.answer(local.sessionKey, local.requestId, given) ? "answered" : "gone"
  }
  const ask = findOpenCode(deps, id)
  if (!ask || !deps.opencode) return "gone"
  if (ask.kind !== kind) return "mismatch"
  const result = await answerOpenCodeRequest(deps.opencode, ask, answer)
  if (result === "answered" || result === "gone") deps.openCodeAsks.close(ask.workspaceId, ask.requestId)
  return result
}
