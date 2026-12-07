import { CLOUD_FALLBACK_TIMEOUT, CLOUD_MODEL, FAST_FALLBACK_TIMEOUT, OLLAMA_BASE_URL, OLLAMA_FALLBACK_MODEL, OLLAMA_PRIMARY_MODEL, OPENAI_API_KEY, PRIMARY_MODEL_TIMEOUT } from "./deepgram-realtime-config"
import { openAiUsage } from "../../../lib/ai-usage"
import type { ResolvedUsage } from "../../../lib/ai-usage"
import { tools } from "./deepgram-realtime-tools"

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool"
  content: string
  tool_call_id?: string
  name?: string
}

interface ToolCall {
  id: string
  name: string
  arguments: string
}

interface LLMResponse {
  content: string
  toolCalls: ToolCall[]
  model: string
  latencyMs: number
  /** Provider-reported token counts, when the provider reported any. */
  usage?: ResolvedUsage | null
}

interface LLMProvider {
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  timeoutMs: number
}

/**
 * Build the LLM provider chain: Ollama primary → Ollama fast → Cloud GPT-4o mini.
 */
function buildProviderChain(): LLMProvider[] {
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

  // Only add cloud fallback if API key is available
  if (OPENAI_API_KEY) {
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

/**
 * Call a single LLM provider with OpenAI-compatible chat/completions API.
 */
async function callLLMProvider(
  provider: LLMProvider,
  messages: ChatMessage[],
  toolDefs: typeof tools,
): Promise<LLMResponse> {
  const startTime = Date.now()
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), provider.timeoutMs)

  try {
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

    const data = await res.json() as any
    const choice = data.choices?.[0]
    if (!choice) throw new Error("No choices in response")

    const message = choice.message
    const content = typeof message?.content === "string" ? message.content : ""

    // Parse tool calls from the response
    const toolCalls: ToolCall[] = []
    if (Array.isArray(message?.tool_calls)) {
      for (const tc of message.tool_calls) {
        if (tc.type === "function" && tc.function?.name) {
          toolCalls.push({
            id: tc.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name: tc.function.name,
            arguments: typeof tc.function.arguments === "string"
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

/**
 * Call LLM with automatic fallback chain. Tries each provider in order;
 * on timeout or connection error, falls through to the next.
 */
export async function callLLMWithFallback(
  messages: ChatMessage[],
  toolDefs: typeof tools,
): Promise<LLMResponse> {
  const chain = buildProviderChain()
  let lastError: Error | null = null

  for (const provider of chain) {
    try {
      console.log(`[deepgram-realtime] Trying LLM provider: ${provider.name} (${provider.model})`)
      const response = await callLLMProvider(provider, messages, toolDefs)
      console.log(
        `[deepgram-realtime] LLM response from ${provider.name}:`,
        `latency=${response.latencyMs}ms, content=${response.content.length} chars, toolCalls=${response.toolCalls.length}`
      )
      return response
    } catch (err) {
      const error = err as Error
      const isAbort = error.name === "AbortError"
      console.warn(
        `[deepgram-realtime] LLM provider ${provider.name} failed:`,
        isAbort ? `timeout after ${provider.timeoutMs}ms` : error.message
      )
      lastError = error
      // Continue to next provider
    }
  }

  // All providers failed — return a graceful error response
  const errorMsg = lastError
    ? `All LLM providers failed. Last error: ${lastError.message}`
    : "No LLM providers available"
  console.error(`[deepgram-realtime] ${errorMsg}`)
  return {
    content: "I'm having trouble connecting to my language model right now. Please try again in a moment.",
    toolCalls: [],
    model: "none",
    latencyMs: 0,
  }
}

// ── Handover Detection ─────────────────────────────────────────
