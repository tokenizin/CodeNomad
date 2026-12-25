import type { EngineEvent } from "../../local-engine/rust-runner.js"
import type { FastifyReply } from "fastify"
import { HISTORY_CHARS, IMAGE_TYPES } from "./local-engine-types.js"
import { LocalEngineStore } from "../../local-engine/store.js"
import type { HistoryAttachment, HistoryMessage } from "../../local-engine/store.js"

/** False once the client is gone; runs keep going and are saved to history. */
export function canWrite(reply: FastifyReply): boolean {
  return !reply.raw.writableEnded && !reply.raw.destroyed
}

export function startStream(reply: FastifyReply) {
  reply.raw.setHeader("Content-Type", "application/x-ndjson; charset=utf-8")
  reply.raw.setHeader("Cache-Control", "no-cache")
  reply.raw.setHeader("X-Accel-Buffering", "no")
  reply.raw.setHeader("X-Local-Engine", "claude-code-rust")
  reply.raw.flushHeaders?.()
  reply.hijack()
  return (event: EngineEvent | Record<string, unknown>) => {
    if (canWrite(reply)) reply.raw.write(JSON.stringify(event) + "\n")
  }
}

// ---------------------------------------------------------------- history → agent

/**
 * Earlier turns for `--history`, oldest first, newest kept within the budget.
 * Failed replies are left out; attachments are noted by name.
 */
export function historyForAgent(history: HistoryMessage[]): Array<{ role: "user" | "assistant"; content: string }> {
  const turns: Array<{ role: "user" | "assistant"; content: string }> = []
  let size = 0
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const message = history[i]
    if (message.isError) continue
    let content = message.text.replace(/\n*_\(stopped\)_\s*$/, "").trim()
    if (message.role === "user" && message.attachments?.length) {
      content += `\n\n[attached: ${message.attachments.map((a) => a.filename).join(", ")}]`
    }
    if (!content.trim()) continue
    if (size + content.length > HISTORY_CHARS) break
    turns.unshift({ role: message.role, content })
    size += content.length
  }
  return turns
}

// ---------------------------------------------------------------- uploads

export type SavedUploads = { images: string[]; promptLines: string[]; attachments: HistoryAttachment[] }

export function saveUploads(
  store: LocalEngineStore,
  sessionKey: string | undefined,
  uploads: Array<{ filename: string; mime?: string; data: string }>,
): SavedUploads {
  const result: SavedUploads = { images: [], promptLines: [], attachments: [] }
  for (const upload of uploads) {
    const data = Buffer.from(upload.data, "base64")
    if (data.length === 0) continue
    const mime = upload.mime?.toLowerCase()
    const file = store.saveAttachment(sessionKey ?? "_unsorted", upload.filename, data)
    result.attachments.push({ filename: upload.filename, mime, path: file })
    // Images go to the model as images (--image); other files by path.
    if (mime && IMAGE_TYPES.has(mime)) result.images.push(file)
    else result.promptLines.push(`Attached file: ${file}`)
  }
  return result
}

// ---------------------------------------------------------------- routes
