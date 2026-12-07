import { TUNNEL_PUBLIC_URL } from "./tokidapp-shared"
import { getRealtimeSessionForUser } from "../../plugins/tokidapp/concierge/openai-realtime"

// ── Voice-Chat Union Injection Helpers ─────────────────────

interface InjectionAttachment {
  fileName: string
  mimeType: string
  blobUrl: string
}

export const injectionDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
export const pendingInjectionPayloads = new Map<string, { content: string; attachments: InjectionAttachment[] }>()

function isInjectionAttachment(value: unknown): value is InjectionAttachment {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  return typeof v.fileName === "string" && typeof v.mimeType === "string" && typeof v.blobUrl === "string"
}

export function normalizeInjectionAttachments(raw: unknown): InjectionAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isInjectionAttachment)
}

/** Emit a tool_result with optional UI resource (generative UI). */
function sendToolResultWithUI(
  send: (msg: string) => void,
  id: string,
  tool: string,
  summary: string,
  uiResource?: { type: string; content: string; title?: string; height?: number },
) {
  send(JSON.stringify({
    type: "tool_result",
    id,
    tool,
    status: "complete",
    summary,
    ...(uiResource ? { uiResource } : {}),
  }))
}

/** Extract per-file extracted text blocks from a file-attachment context message.
 *  Content format: `[fileName (mimeType)]:\n<extracted text>` */
export function extractFileTexts(content: string): Record<string, string> {
  const result: Record<string, string> = {}
  const sectionMatch = content.match(/Extracted file contents:\n?([\s\S]*)/i)
  if (!sectionMatch) return result
  const section = sectionMatch[1]
  const blockRegex = /\[(.+?)\s*\(([^)]+)\)\]:\n([\s\S]*?)(?=\n\[|$)/g
  let match: RegExpExecArray | null
  while ((match = blockRegex.exec(section)) !== null) {
    result[match[1].trim()] = match[3].trim()
  }
  return result
}

/** Strip file-attachment metadata from content, leaving any user-typed text. */
export function stripFileMetadata(content: string): string {
  return content
    .replace(/\[File attachment:[\s\S]*?\](?:\n\nExtracted file contents:[\s\S]*)?$/i, "")
    .trim()
}

/** Build Realtime API content items from a text message and optional attachments.
 *  Images become native `input_image` items; non-images become `input_text` with
 *  extracted text. Multiple files are batched into one content array. */
export function buildRealtimeContentItems(
  content: string,
  attachments: InjectionAttachment[],
): Array<{ type: string; [key: string]: unknown }> {
  const items: Array<{ type: string; [key: string]: unknown }> = []

  if (attachments.length === 0) {
    items.push({ type: "input_text", text: content })
    return items
  }

  const extractedTexts = extractFileTexts(content)
  let imageCount = 0

  for (const att of attachments) {
    const isImage = att.mimeType?.toLowerCase().startsWith("image/")
    if (isImage) {
      if (imageCount >= 3) continue
      imageCount++
      const proxyUrl = `${TUNNEL_PUBLIC_URL}/api/tokidapp/files/proxy?blobUrl=${encodeURIComponent(att.blobUrl)}`
      items.push({
        type: "input_image",
        image_url: proxyUrl,
        detail: "auto",
      })
    } else {
      const text = extractedTexts[att.fileName] || `[${att.fileName} (${att.mimeType})]`
      items.push({
        type: "input_text",
        text: `[${att.fileName}]\n${text}`,
      })
    }
  }

  const userText = stripFileMetadata(content)
  if (userText) {
    items.push({ type: "input_text", text: userText })
  }

  return items
}

/** Inject a text/file message into the active Realtime session after a 300ms
 *  debounce. Only the latest message in a rapid burst is injected. */
export function scheduleRealtimeInjection(
  sessionId: string,
  content: string,
  attachments: InjectionAttachment[],
) {
  const existing = injectionDebounceTimers.get(sessionId)
  if (existing) clearTimeout(existing)

  pendingInjectionPayloads.set(sessionId, { content, attachments })

  const timer = setTimeout(() => {
    injectionDebounceTimers.delete(sessionId)
    const pending = pendingInjectionPayloads.get(sessionId)
    pendingInjectionPayloads.delete(sessionId)
    if (!pending) return

    const rtSession = getRealtimeSessionForUser(sessionId)
    if (!rtSession?.connected) {
      console.log("[tokidapp] no active Realtime session for injection, falling through to routeMessage")
      return
    }

    const contentItems = buildRealtimeContentItems(pending.content, pending.attachments)

    // Step 1: Inject the image/text into the conversation context FIRST
    // so any subsequent response.create sees it immediately.
    rtSession.ws.send(JSON.stringify({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: contentItems,
      },
    }))

    // Step 2: Cancel any in-progress response (so the AI stops speaking
    // and processes the new context). Uses the resolved rtSession directly
    // instead of sessionId to avoid cross-socket lookup mismatches.
    if (rtSession.responseInProgress) {
      rtSession.ws.send(JSON.stringify({ type: "response.cancel" }))
      rtSession.responseInProgress = false
      // Drain queue — any dequeued response.create now sees the image context
      const next = rtSession.pendingResponseQueue.shift()
      if (next) next()
    }

    // Step 3: Trigger a new response (or queue if one was just dequeued)
    if (!rtSession.responseInProgress) {
      rtSession.responseInProgress = true
      rtSession.ws.send(JSON.stringify({ type: "response.create" }))
    } else {
      rtSession.pendingResponseQueue.push(() => {
        if (rtSession.connected) {
          rtSession.responseInProgress = true
          rtSession.ws.send(JSON.stringify({ type: "response.create" }))
        }
      })
    }
  }, 300)

  injectionDebounceTimers.set(sessionId, timer)
}
