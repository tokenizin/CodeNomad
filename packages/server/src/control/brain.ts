/**
 * The model Mistro thinks with. Work titles and goals go to it, so it stays on this machine unless a server is named:
 * MISTRO_BASE_URL and MISTRO_MODEL (any OpenAI-style server, with MISTRO_API_KEY), then Ultron, then Ollama.
 */
import { DEFAULT_LOCAL_LLM_MODEL, normalizeHost } from "../local-llm/service.js"
import { stripThinkingContent } from "../plugins/tokidapp/concierge/speech-sanitize.js"
import { resolveUltronConfig, ultronChat, type UltronChatMessage, type UltronToolCall } from "../plugins/tokidapp/concierge/ultron-client.js"

export type BrainMessage = UltronChatMessage
export interface Thought {
  text: string
  calls: UltronToolCall[]
}
export type Brain = (messages: BrainMessage[], tools?: unknown[]) => Promise<Thought>

export class NoBrainError extends Error {}

const TIMEOUT_MS = 90_000

export const think: Brain = async (messages, tools = []) => {
  const own = process.env.MISTRO_BASE_URL?.trim().replace(/\/+$/, "").replace(/\/v1$/, "")
  const chain = [
    ...(own ? [{ name: "Mistro's own server", model: process.env.MISTRO_MODEL?.trim(), config: { baseUrl: own, apiKey: process.env.MISTRO_API_KEY?.trim(), timeoutMs: TIMEOUT_MS } }] : []),
    { name: "Ultron", model: undefined, config: { ...resolveUltronConfig(), timeoutMs: TIMEOUT_MS } },
    { name: "Ollama", model: DEFAULT_LOCAL_LLM_MODEL, config: { baseUrl: normalizeHost(), timeoutMs: TIMEOUT_MS } },
  ]
  const failures: string[] = []
  for (const { name, model, config } of chain) {
    try {
      const { content, toolCalls } = await ultronChat(messages, tools, { model, config })
      return { text: stripThinkingContent(content), calls: toolCalls }
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new NoBrainError(failures.join("; "))
}
