import { describeVerdict, extractReply, judgeAcknowledgment, type ReplyFormat } from "./reply-check"
import { classifyError, isGoneResponse } from "./tester-classify"
import { DEFAULT_TIMEOUT, TEST_MAX_TOKENS, TEST_PROMPT, providerHeaders } from "./tester-constants"
import { buildRecommendations } from "./tester-recommendations"
import type { ModelTestResult, TestModelOptions } from "./tester-types"

/**
 * Turn a successful (HTTP 200) response into the test result. The model is
 * "available" only when its reply acknowledges the prompt; an empty reply is
 * unverified (could be a token budget spent on reasoning) and a reply that
 * ignores the prompt is a failure. Neither is `unsupported`, so a later test
 * can still pass.
 */
export async function acknowledgmentResult(
  options: Pick<TestModelOptions, "providerId" | "modelId">,
  latencyMs: number,
  format: ReplyFormat,
  response: Response,
): Promise<ModelTestResult> {
  const { providerId, modelId } = options
  const verdict = judgeAcknowledgment(extractReply(format, await response.json().catch(() => null)))
  if (verdict.kind === "acknowledged") {
    return { providerId, modelId, status: "available", latencyMs, testedAt: Date.now(), acknowledged: true }
  }
  const status = verdict.kind === "empty" ? "unknown" : "error"
  const details = describeVerdict(verdict)
  return {
    providerId,
    modelId,
    status,
    latencyMs,
    errorDetails: details,
    recommendations: buildRecommendations(providerId, status, details),
    testedAt: Date.now(),
  }
}

/** An alternate request for OpenAI-style endpoints that are not /chat/completions. */
export interface OpenAIStyleRequest {
  path: string
  body: Record<string, unknown>
}

export async function testModelViaOpenAICompatible(options: TestModelOptions, request?: OpenAIStyleRequest): Promise<ModelTestResult> {
  const { providerId, modelId, apiKey, baseUrl, timeoutMs = DEFAULT_TIMEOUT } = options
  const startTime = Date.now()
  const path = request?.path ?? "/chat/completions"
  const body = request?.body ?? {
    model: modelId,
    messages: [{ role: "user", content: TEST_PROMPT }],
    max_tokens: TEST_MAX_TOKENS,
    temperature: 0,
  }
  
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { "Authorization": `Bearer ${apiKey}` } : {}),
        ...providerHeaders(providerId),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    
    clearTimeout(timeoutId)
    const latencyMs = Date.now() - startTime
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      const errorMessage = errorData.error?.message || `HTTP ${response.status}: ${response.statusText}`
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

    // A 200 only means the endpoint answered: the reply must acknowledge the prompt.
    return acknowledgmentResult(options, latencyMs, request?.path === "/responses" ? "responses" : "chat-completions", response)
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

export async function testModelViaAnthropic(options: TestModelOptions): Promise<ModelTestResult> {
  const { providerId, modelId, apiKey, baseUrl = "https://api.anthropic.com/v1", timeoutMs = DEFAULT_TIMEOUT } = options
  const startTime = Date.now()
  
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey || "",
        // OpenCode Go accepts bearer auth on /messages; Anthropic ignores it
        ...(apiKey && providerId !== "anthropic" ? { Authorization: `Bearer ${apiKey}` } : {}),
        "anthropic-version": "2023-06-01",
        ...providerHeaders(providerId),
      },
      body: JSON.stringify({
        model: modelId,
        max_tokens: TEST_MAX_TOKENS,
        messages: [{ role: "user", content: TEST_PROMPT }],
      }),
      signal: controller.signal,
    })
    
    clearTimeout(timeoutId)
    const latencyMs = Date.now() - startTime
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      const errorMessage = errorData.error?.message || `HTTP ${response.status}: ${response.statusText}`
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

    return acknowledgmentResult(options, latencyMs, "messages", response)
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

export async function testModelViaGoogle(options: TestModelOptions): Promise<ModelTestResult> {
  const { providerId, modelId, apiKey, timeoutMs = DEFAULT_TIMEOUT } = options
  const startTime = Date.now()
  
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: TEST_PROMPT }] }],
        generationConfig: { maxOutputTokens: TEST_MAX_TOKENS, temperature: 0 },
      }),
      signal: controller.signal,
    })
    
    clearTimeout(timeoutId)
    const latencyMs = Date.now() - startTime
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      const errorMessage = errorData.error?.message || `HTTP ${response.status}: ${response.statusText}`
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

    return acknowledgmentResult(options, latencyMs, "google", response)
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
