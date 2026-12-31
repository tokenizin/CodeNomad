/** Reads and answers one OpenCode request, in the folder and the API version it was made in. */
import type { MonitorRequestPayload } from "../api-types.js"
import { openCodeFetch, type OpenCodeCollectorDeps } from "./collectors/opencode.js"
import type { OpenCodeAsk } from "./opencode-asks.js"
import type { AnswerResult, MonitorAnswer } from "./requests.js"

const READ_TIMEOUT_MS = 4000
const ANSWER_TIMEOUT_MS = 15_000

async function readJson<T>(deps: OpenCodeCollectorDeps, workspaceId: string, route: string): Promise<T | null> {
  try {
    const res = await openCodeFetch(deps, workspaceId, route, { timeoutMs: READ_TIMEOUT_MS })
    return res?.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

/** Requests of the older API are kept per folder, so the session's own folder has to be named. */
async function folderQuery(deps: OpenCodeCollectorDeps, ask: OpenCodeAsk): Promise<string> {
  const session = await readJson<{ directory?: string }>(deps, ask.workspaceId, `/session/${encodeURIComponent(ask.sessionId)}`)
  return session?.directory ? `?directory=${encodeURIComponent(session.directory)}` : ""
}

export async function readOpenCodeRequest(deps: OpenCodeCollectorDeps, ask: OpenCodeAsk): Promise<MonitorRequestPayload["request"] | null> {
  type Row = MonitorRequestPayload["request"]
  const rows =
    ask.api === "v2"
      ? (await readJson<{ data?: Row[] }>(deps, ask.workspaceId, `/api/session/${encodeURIComponent(ask.sessionId)}/${ask.kind}`))?.data
      : await readJson<Row[]>(deps, ask.workspaceId, `/${ask.kind}${await folderQuery(deps, ask)}`)
  return (Array.isArray(rows) && rows.find((row) => row?.id === ask.requestId)) || null
}

export async function answerOpenCodeRequest(deps: OpenCodeCollectorDeps, ask: OpenCodeAsk, answer: MonitorAnswer): Promise<AnswerResult> {
  const action = "dismissed" in answer ? "reject" : "reply"
  const id = encodeURIComponent(ask.requestId)
  const route =
    ask.api === "v2"
      ? `/api/session/${encodeURIComponent(ask.sessionId)}/${ask.kind}/${id}/${action}`
      : `/${ask.kind}/${id}/${action}${await folderQuery(deps, ask)}`
  try {
    const res = await openCodeFetch(deps, ask.workspaceId, route, {
      timeoutMs: ANSWER_TIMEOUT_MS,
      ...("dismissed" in answer ? { method: "POST" } : { method: "POST", body: answer }),
    })
    if (res?.ok) return "answered"
    return res?.status === 404 ? "gone" : "failed"
  } catch {
    return "failed"
  }
}
