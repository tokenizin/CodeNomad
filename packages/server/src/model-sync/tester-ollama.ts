import { classifyError, isGoneResponse } from "./tester-classify"
import { DEFAULT_TIMEOUT, TEST_MAX_TOKENS, TEST_PROMPT } from "./tester-constants"
import { buildRecommendations } from "./tester-recommendations"
import { acknowledgmentResult } from "./tester-transports"
import type { ModelTestResult, TestModelOptions } from "./tester-types"

// Local models can take a long time to load from disk on first use
const OLLAMA_MIN_TIMEOUT = Number(process.env.OLLAMA_TEST_TIMEOUT_MS) || 60_000

/**
 * Does this model embed? /api/embed is the current endpoint; older servers
 * only serve the legacy /api/embeddings. Either answering means the model
 * exists and embeds — it just cannot chat.
 */
async function testOllamaEmbedding(baseUrl: string, modelId: string, timeoutMs: number): Promise<boolean> {
  const probes: Array<{ path: string; body: Record<string, unknown> }> = [
    { path: "/api/embed", body: { model: modelId, input: "test" } },
    { path: "/api/embeddings", body: { model: modelId, prompt: "test" } },
  ]
  for (const { path, body } of probes) {
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (response.ok) return true
    } catch {
      // This endpoint did not answer; try the next one.
    }
  }
  return false
}

export async function testModelViaOllama(options: TestModelOptions): Promise<ModelTestResult> {
  const { providerId, modelId, baseUrl = "http://localhost:11434" } = options
  const timeoutMs = Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT, OLLAMA_MIN_TIMEOUT)
  const startTime = Date.now()
  
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    
    // Reasoning models (qwen3, deepseek-r1, ...) spend a small token budget on
    // thinking and return an empty `response`, which reads as "not verified".
    // `think: false` makes them answer directly. A server or model that rejects
    // the flag is retried once without it.
    const generate = (thinkOff: boolean) =>
      fetch(`${baseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelId,
          prompt: TEST_PROMPT,
          stream: false,
          ...(thinkOff ? { think: false } : {}),
          options: { num_predict: TEST_MAX_TOKENS, temperature: 0 },
        }),
        signal: controller.signal,
      })

    let response = await generate(true)
    if (response.status === 400) {
      const rejected = await response.clone().json().catch(() => ({}))
      if (/think/i.test(String(rejected?.error ?? ""))) response = await generate(false)
    }

    clearTimeout(timeoutId)
    const latencyMs = Date.now() - startTime
    
    if (!response.ok) {
      const errorData = (await response.json().catch(() => null)) ?? {}
      const errorMessage = errorData.error || `HTTP ${response.status}: ${response.statusText}`
      // A model that refuses to generate at all is not a chat model: Ollama
      // answers "does not support generate" for embedding models. Confirm with
      // the embed endpoints; either way it cannot acknowledge a chat prompt,
      // so it stays unverified rather than failing as a broken chat model.
      if (String(errorMessage).includes("does not support generate")) {
        const embeds = await testOllamaEmbedding(baseUrl, modelId, timeoutMs)
        const details = embeds
          ? "Not verified: embedding model, it cannot acknowledge a chat prompt"
          : "Not verified: this model does not support text generation (likely an embedding model), so it cannot acknowledge a chat prompt"
        return {
          providerId,
          modelId,
          status: "unknown",
          latencyMs: Date.now() - startTime,
          errorDetails: details,
          recommendations: buildRecommendations(providerId, "unknown", details),
          testedAt: Date.now(),
        }
      }
      const { status, details, unsupported } = classifyError(new Error(errorMessage))
      const gone = isGoneResponse(response.status, String(errorMessage))
      const result: ModelTestResult = {
        providerId,
        modelId,
        status,
        latencyMs,
        errorDetails: details,
        testedAt: Date.now(),
        gone,
        ...(unsupported ? { unsupported: true } : {}),
      }
      if (status !== "available") result.recommendations = buildRecommendations(providerId, status, details, response.status)
      return result
    }

    return acknowledgmentResult(options, latencyMs, "ollama", response)
  } catch (error) {
    const latencyMs = Date.now() - startTime
    const { status, details, unsupported } = classifyError(error)
    const result: ModelTestResult = {
      providerId,
      modelId,
      status,
      latencyMs,
      errorDetails: details,
      testedAt: Date.now(),
      ...(unsupported ? { unsupported: true } : {}),
    }
    if (status !== "available") result.recommendations = buildRecommendations(providerId, status, details, undefined)
    return result
  }
}
