/** Tool steps of a session, as the monitor shows them: a short line in the thread, and the whole step when it is opened. */
import type { MonitorStep, MonitorStepPayload } from "../api-types.js"
import { clip, iso } from "./collectors/shared.js"

const MAX_TITLE = 160
export const MAX_STEP_TEXT = 60_000
/** The inputs that say most about a call, best first. */
const TITLE_KEYS = ["command", "filePath", "file_path", "path", "pattern", "query", "url", "prompt"]

/** What both engines know of a tool call. */
export interface ToolCall {
  id: string
  tool: string
  status: string
  title?: string
  input?: Record<string, unknown>
  output?: string
  startedAt?: number
  endedAt?: number
  /** The monitor row of the session this call started. */
  conversationId?: string
}

const STATUSES: ReadonlyArray<MonitorStep["status"]> = ["pending", "running", "completed", "error"]

function titleOf(call: ToolCall): string | null {
  // The description first: OpenCode replaces the title of a command when it ends, and the line should not change under the reader.
  const texts = [call.input?.description, call.title, ...TITLE_KEYS.map((key) => call.input?.[key])]
  return clip(texts.find((text): text is string => typeof text === "string" && text.trim() !== ""), MAX_TITLE)
}

export function toStep(call: ToolCall): MonitorStep {
  const title = titleOf(call)
  const startedAt = iso(call.startedAt)
  const endedAt = iso(call.endedAt)
  return {
    id: call.id,
    tool: call.tool,
    status: STATUSES.find((status) => status === call.status) ?? "pending",
    ...(title ? { title } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(call.conversationId ? { conversationId: call.conversationId } : {}),
  }
}

/** The end of a long output is kept: that is where a running command is, and where a failed one says why. */
export function toStepPayload(call: ToolCall): MonitorStepPayload {
  const input = Object.keys(call.input ?? {}).length > 0 ? JSON.stringify(call.input, null, 2) : ""
  const output = call.output ?? ""
  return {
    step: toStep(call),
    input: input.slice(0, MAX_STEP_TEXT),
    output: output.slice(-MAX_STEP_TEXT),
    truncated: input.length > MAX_STEP_TEXT || output.length > MAX_STEP_TEXT,
  }
}
