/**
 * "Did the model actually answer the test prompt?"
 *
 * A model is only offered in the picker once its reply to the test prompt
 * ("Say 'OK' if you can receive this message.") acknowledges it. An HTTP 200
 * is not enough: gateways answer 200 with an empty body, an error object or
 * a refusal for models they cannot really serve.
 *
 * Pure functions over parsed JSON, one extractor per API surface.
 */

export type ReplyFormat = "chat-completions" | "messages" | "responses" | "google" | "ollama"

export type AckVerdict =
  /** The reply acknowledges the prompt. */
  | { kind: "acknowledged"; reply: string }
  /** The model answered with text, but not an acknowledgment. */
  | { kind: "wrong"; reply: string }
  /** No usable text (empty, or the token budget went to reasoning). */
  | { kind: "empty"; finish?: string }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value
  if (Array.isArray(value)) return value.map(textOf).join("")
  const r = record(value)
  if (typeof r.text === "string") return r.text
  if (typeof r.output_text === "string") return r.output_text
  return ""
}

/** The assistant text and finish reason from a successful response body. */
export interface ReplyText {
  text: string
  finish?: string
  /** The model produced reasoning but no answer text (it was working, the budget ran out). */
  thoughtOnly?: boolean
  /** The model answered with a tool call instead of text (tool-call-only models). */
  toolCall?: boolean
}

export function extractReply(format: ReplyFormat, body: unknown): ReplyText {
  const b = record(body)
  switch (format) {
    case "chat-completions": {
      const choice = record(Array.isArray(b.choices) ? b.choices[0] : undefined)
      const message = record(choice.message)
      return {
        text: textOf(message.content),
        finish: typeof choice.finish_reason === "string" ? choice.finish_reason : undefined,
        // Tool-call-only models answer with a tool call instead of text.
        toolCall: Array.isArray(message.tool_calls) && message.tool_calls.length > 0,
      }
    }
    case "messages": {
      const blocks = Array.isArray(b.content) ? b.content : []
      return {
        // Skip "thinking" blocks: only text blocks can acknowledge.
        text: blocks.filter((block) => record(block).type === "text").map(textOf).join(""),
        finish: typeof b.stop_reason === "string" ? b.stop_reason : undefined,
      }
    }
    case "responses": {
      if (typeof b.output_text === "string" && b.output_text) return { text: b.output_text }
      const messages = (Array.isArray(b.output) ? b.output : []).filter((item) => record(item).type === "message")
      return {
        text: messages.map((item) => textOf(record(item).content)).join(""),
        finish: typeof record(b.incomplete_details).reason === "string" ? (record(b.incomplete_details).reason as string) : undefined,
      }
    }
    case "google": {
      const candidate = record(Array.isArray(b.candidates) ? b.candidates[0] : undefined)
      const parts = Array.isArray(record(candidate.content).parts) ? (record(candidate.content).parts as unknown[]) : []
      return {
        text: parts.filter((part) => record(part).thought !== true).map(textOf).join(""),
        finish: typeof candidate.finishReason === "string" ? candidate.finishReason : undefined,
      }
    }
    case "ollama": {
      const text = typeof b.response === "string" ? b.response : ""
      return {
        text,
        finish: typeof b.done_reason === "string" ? b.done_reason : undefined,
        // Ollama reports reasoning separately; a reasoning-only reply still proves the model ran.
        thoughtOnly: !text.trim() && typeof b.thinking === "string" && b.thinking.trim().length > 0,
      }
    }
  }
}

/** "OK", "Ok.", "OK!", "Okay" ... anywhere in the reply, as a word of its own. */
const ACKNOWLEDGES = /\bok(ay)?\b/i

export function judgeAcknowledgment(reply: ReplyText): AckVerdict {
  const text = reply.text.trim()
  if (!text && reply.thoughtOnly) return { kind: "acknowledged", reply: "(reasoning only)" }
  // A tool-call-only model answers the prompt with a tool call; the call is
  // the acknowledgment (the tester's tool is the only one it can call).
  if (!text && reply.toolCall) return { kind: "acknowledged", reply: "(tool call)" }
  if (!text) return { kind: "empty", finish: reply.finish }
  return ACKNOWLEDGES.test(text) ? { kind: "acknowledged", reply: text } : { kind: "wrong", reply: text }
}

export function describeVerdict(verdict: Exclude<AckVerdict, { kind: "acknowledged" }>): string {
  if (verdict.kind === "empty") {
    return `Not verified: the model returned an empty reply${verdict.finish ? ` (finish: ${verdict.finish})` : ""}`
  }
  const shown = verdict.reply.length > 80 ? `${verdict.reply.slice(0, 80)}…` : verdict.reply
  return `No acknowledgment: expected a reply containing "OK", got "${shown}"`
}
