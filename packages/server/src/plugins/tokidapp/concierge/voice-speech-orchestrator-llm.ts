import type { ChatMessage, LLMProvider, LLMResponse, ToolCall } from "./voice-speech-orchestrator-types"
import { PreSessionAudioManager } from "./audio-buffer"
import { ollamaUsage, openAiUsage } from "../../../lib/ai-usage"
import { stripThinkingContent } from "./speech-sanitize"

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434"
/** Prefer Ornith when enabled — local voice fallback should use the same local chat model. */
const OLLAMA_PRIMARY_MODEL =
  process.env.OLLAMA_PRIMARY_MODEL?.trim() ||
  (process.env.ORNITH_ENABLED?.trim() === "true"
    ? process.env.ORNITH_MODEL_ID?.trim() || "ornith:latest"
    : "llama3.1:8b")
const OLLAMA_FALLBACK_MODEL = process.env.OLLAMA_FALLBACK_MODEL?.trim() || "qwen3:8b"
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || ""
const CLOUD_MODEL = "gpt-4o-mini"
/** When true, local voice never calls OpenAI for LLM (default). */
export const LOCAL_VOICE_NO_CLOUD =
  process.env.VOICE_LOCAL_NO_CLOUD?.trim().toLowerCase() !== "false"

const PRIMARY_MODEL_TIMEOUT = parseInt(process.env.PRIMARY_MODEL_TIMEOUT || "15000", 10)
const FAST_FALLBACK_TIMEOUT = parseInt(process.env.FAST_FALLBACK_TIMEOUT || "10000", 10)
const CLOUD_FALLBACK_TIMEOUT = parseInt(process.env.CLOUD_FALLBACK_TIMEOUT || "10000", 10)

export const LOG_PREFIX = "[voice-speech-orchestrator]"

// ── Pre-session Audio Manager (exported for WS handler) ────────────────

/** Manages audio chunks that arrive before a session is fully initialized. */
export const preSessionAudio = new PreSessionAudioManager(256)

// ── LLM Provider Chain Builder ─────────────────────────────────────────

export interface BuildProviderChainOptions {
  /** When false, never append cloud OpenAI (used by local / no-cloud voice). Default true for Deepgram. */
  allowCloud?: boolean
}

/**
 * Build the LLM fallback chain: Ollama primary → Ollama fast → optional Cloud GPT-4o mini.
 * Cloud is omitted when allowCloud=false or OPENAI_API_KEY is unset.
 */
export function buildProviderChain(options: BuildProviderChainOptions = {}): LLMProvider[] {
  const allowCloud = options.allowCloud !== false
  const chain: LLMProvider[] = [
    {
      name: "ollama-primary",
      baseUrl: OLLAMA_BASE_URL,
      model: OLLAMA_PRIMARY_MODEL,
      timeoutMs: PRIMARY_MODEL_TIMEOUT,
    },
    {
      name: "ollama-fallback",
      baseUrl: OLLAMA_BASE_URL,
      model: OLLAMA_FALLBACK_MODEL,
      timeoutMs: FAST_FALLBACK_TIMEOUT,
    },
  ]

  if (allowCloud && OPENAI_API_KEY) {
    chain.push({
      name: "cloud-openai",
      baseUrl: "https://api.openai.com",
      model: CLOUD_MODEL,
      apiKey: OPENAI_API_KEY,
      timeoutMs: CLOUD_FALLBACK_TIMEOUT,
    })
  }

  return chain
}

// ── Single-Provider LLM Call ───────────────────────────────────────────

/**
 * Call a single LLM provider.
 * Ollama/Ornith: native `/api/chat` with `think: false` (avoids CoT in content).
 * Others: OpenAI-compatible `/v1/chat/completions`.
 */
async function callLLMProvider(
  provider: LLMProvider,
  messages: ChatMessage[],
  toolDefs: unknown[] = [],
): Promise<LLMResponse> {
  const startTime = Date.now()
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), provider.timeoutMs)

  try {
    const useOllamaNative = provider.name.startsWith("ollama")

    if (useOllamaNative) {
      const body = {
        model: provider.model,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        stream: false,
        think: false,
      }
      const res = await fetch(`${provider.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!res.ok) {
        const errorText = await res.text().catch(() => "unknown error")
        throw new Error(`HTTP ${res.status}: ${errorText.slice(0, 200)}`)
      }
      const data = (await res.json()) as any
      const raw =
        typeof data?.message?.content === "string" ? data.message.content : ""
      return {
        content: stripThinkingContent(raw),
        toolCalls: [],
        model: provider.model,
        latencyMs: Date.now() - startTime,
        usage: ollamaUsage(data),
      }
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    }
    if (provider.apiKey) {
      headers["Authorization"] = `Bearer ${provider.apiKey}`
    }

    const body = {
      model: provider.model,
      messages,
      tools: toolDefs.length > 0 ? toolDefs : undefined,
      tool_choice: toolDefs.length > 0 ? "auto" : undefined,
      stream: false,
    }

    const res = await fetch(`${provider.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    if (!res.ok) {
      const errorText = await res.text().catch(() => "unknown error")
      throw new Error(`HTTP ${res.status}: ${errorText.slice(0, 200)}`)
    }

    const data = (await res.json()) as any
    const choice = data.choices?.[0]
    if (!choice) throw new Error("No choices in response")

    const message = choice.message
    const content = stripThinkingContent(
      typeof message?.content === "string" ? message.content : "",
    )

    const toolCalls: ToolCall[] = []
    if (Array.isArray(message?.tool_calls)) {
      for (const tc of message.tool_calls) {
        if (tc.type === "function" && tc.function?.name) {
          toolCalls.push({
            id: tc.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: tc.function.name,
            arguments:
              typeof tc.function.arguments === "string"
                ? tc.function.arguments
                : JSON.stringify(tc.function.arguments || {}),
          })
        }
      }
    }

    return {
      content,
      toolCalls,
      model: provider.model,
      latencyMs: Date.now() - startTime,
      usage: openAiUsage(data),
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

// ── LLM Fallback Chain (Exported) ──────────────────────────────────────

/**
 * Call LLM with automatic fallback chain. Tries each provider in order;
 * on timeout or connection error, falls through to the next.
 *
 * Exported so deepgram-realtime.ts can use the same chain instead of
 * duplicating the logic.
 *
 * @param messages - Conversation context
 * @param toolDefs - Tool definitions (OpenAI function-calling format)
 * @returns LLM response from the first successful provider
 */
export async function callLLMWithFallback(
  messages: ChatMessage[],
  toolDefs: unknown[] = [],
  options: BuildProviderChainOptions = {},
): Promise<LLMResponse> {
  const chain = buildProviderChain(options)
  let lastError: Error | null = null

  for (const provider of chain) {
    try {
      console.log(
        `${LOG_PREFIX} Trying LLM provider: ${provider.name} (${provider.model})`
      )
      const response = await callLLMProvider(provider, messages, toolDefs)
      console.log(
        `${LOG_PREFIX} LLM response from ${provider.name}:`,
        `latency=${response.latencyMs}ms, content=${response.content.length} chars, toolCalls=${response.toolCalls.length}`
      )
      return response
    } catch (err) {
      const error = err as Error
      const isAbort = error.name === "AbortError"
      console.warn(
        `${LOG_PREFIX} LLM provider ${provider.name} failed:`,
        isAbort ? `timeout after ${provider.timeoutMs}ms` : error.message
      )
      lastError = error
    }
  }

  const errorMsg = lastError
    ? `All LLM providers failed. Last error: ${lastError.message}`
    : "No LLM providers available"
  console.error(`${LOG_PREFIX} ${errorMsg}`)
  return {
    content:
      "I'm having trouble connecting to my language model right now. Please try again in a moment.",
    toolCalls: [],
    model: "none",
    latencyMs: 0,
  }
}

// ── OpenAI Realtime Adapter ────────────────────────────────────────────
