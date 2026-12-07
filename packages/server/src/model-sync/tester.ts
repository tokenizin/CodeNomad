import type { ModelStatus } from "../../../ui/src/types/session"
import { readFileSync, existsSync, statSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"
import { randomUUID } from "node:crypto"
import { findOpencodeJson } from "./service"

export interface ModelTestResult {
  providerId: string
  modelId: string
  status: ModelStatus
  latencyMs: number
  errorDetails?: string
  testedAt: number
  /** Provider answered 404/410 for this model (not found / retired) */
  gone?: boolean
  /** Set by the server when a gone model was removed from the list */
  removed?: boolean
  /**
   * True when the provider rejects this model outright (not found, retired,
   * batch-only, privacy-blocked, BYOK-only): the model is deleted from the
   * sync cache + removed list so later syncs/tests never see it again.
   * Inconclusive failures (key/timeout/rate/server/network) never set this.
   */
  unsupported?: boolean
  /** User-facing remediation steps for non-available results (recommendations). */
  recommendations?: string[]
}

export interface TestModelOptions {
  providerId: string
  modelId: string
  apiKey?: string
  baseUrl?: string
  timeoutMs?: number
}

// OpenCode Go rejects requests without a session header ("Request is missing
// x-opencode-session and cannot be routed efficiently"). OpenCode sends its
// session id (ses_...); use one id per server process for test calls.
const OPENCODE_TEST_SESSION = `ses_${randomUUID().replace(/-/g, "")}`

function providerHeaders(providerId: string): Record<string, string> {
  return providerId === "opencode-go" ? { "x-opencode-session": OPENCODE_TEST_SESSION } : {}
}

const TEST_PROMPT = "Say 'OK' if you can receive this message."
const DEFAULT_TIMEOUT = 15_000

/** The exact request body sent for OpenAI-compatible / Anthropic chat tests. */
export const TEST_REQUEST_BODY = {
  messages: [{ role: "user", content: TEST_PROMPT }],
  max_tokens: 10,
  temperature: 0,
}

/**
 * Where the user can go to fix each failure class, per provider. Keys are
 * failure-class ids used by buildRecommendations; values are doc/console URLs
 * plus concrete steps. Unknown providers fall back to the provider-agnostic
 * "openrouter" entry (most synced models route through it) when present.
 */
const RECOMMENDATION_DOCS: Record<string, { url: string; label: string }> = {
  openrouter: { url: "https://openrouter.ai/settings/keys", label: "OpenRouter keys" },
  anthropic: { url: "https://console.anthropic.com/settings/keys", label: "Anthropic keys" },
  google: { url: "https://aistudio.google.com/apikey", label: "Google AI Studio keys" },
  openai: { url: "https://platform.openai.com/api-keys", label: "OpenAI keys" },
  nvidia: { url: "https://build.nvidia.com/settings/api-keys", label: "NVIDIA NIM keys" },
  nous: { url: "https://inference-api.nousresearch.com/", label: "Nous Research Inference API" },
  "opencode-go": { url: "https://opencode.ai/docs/go/", label: "OpenCode Go docs" },
  ollama: { url: "https://github.com/ollama/ollama/blob/main/docs/faq.md", label: "Ollama FAQ" },
}

/**
 * Concrete, user-facing remediation steps for a non-available test result.
 * `details` is the classified errorDetails string; `httpStatus` is the raw
 * response status when the provider answered with one.
 */
export function buildRecommendations(
  providerId: string,
  status: ModelStatus,
  details: string | undefined,
  httpStatus?: number,
): string[] {
  const lower = (details ?? "").toLowerCase()
  const out: string[] = []
  const keyDocs = RECOMMENDATION_DOCS[providerId]
  const keyEnv = PROVIDER_KEY_ENV[providerId] ?? []

  if (status === "unknown" && lower.startsWith("no api key")) {
    if (keyDocs) out.push(`Create or copy an API key at ${keyDocs.label}: ${keyDocs.url}`)
    if (keyEnv.length > 0) out.push(`Set ${keyEnv.join(" or ")} in the server environment, or add provider.${providerId}.options.apiKey to opencode.json, or run \`opencode auth login\`.`)
  } else if (status === "unknown" && lower.startsWith("authentication error")) {
    out.push("The provider rejected the stored credentials. Re-run `opencode auth login` or refresh the API key, then test again.")
    if (keyDocs) out.push(`Manage keys at ${keyDocs.label}: ${keyDocs.url}`)
  } else if (status === "unknown" && lower.startsWith("timeout")) {
    out.push("The provider did not answer within the timeout. For local providers verify the server is running (e.g. `ollama serve`), then raise the timeout via OLLAMA_TEST_TIMEOUT_MS or the test request's timeoutMs.")
  } else if (status === "unknown" && lower.startsWith("rate limited")) {
    out.push("Rate limited — wait for the window to pass and test again. Check usage/billing dashboards for quota.")
  } else if (status === "unknown" && lower.startsWith("server error")) {
    out.push("The provider returned a 5xx server error. Retry later; if it persists check the provider status page.")
  } else if (status === "unknown" && lower.startsWith("network error")) {
    out.push("Network unreachable. Verify connectivity and the provider base URL, then test again.")
  } else if (status === "insufficient_funds" && lower.startsWith("usage limit reached")) {
    out.push("The daily/weekly/monthly allowance for this key or plan is used up. Wait for the limit to reset, upgrade the plan, or switch to another key or provider.")
    if (keyDocs) out.push(`Check usage and limits at ${keyDocs.label}: ${keyDocs.url}`)
  } else if (status === "error" && lower.startsWith("desktop app only")) {
    out.push("The provider only serves this model through its own desktop app / first-party client, so it cannot be called from here. Use it in that app, or remove it from the model list.")
  } else if (status === "insufficient_funds") {
    if (keyDocs) out.push(`Add credits / update billing at ${keyDocs.label}: ${keyDocs.url}`)
    out.push("The provider account has no usable credits or quota. Top up or switch to a key with access to this model.")
  } else if (status === "error") {
    if (lower.includes("batch-only")) {
      out.push("This model only exists for batch endpoints; it can never be tested or used for chat here. It is removed from the model list.")
    } else if (lower.includes("byok")) {
      out.push("This model requires your own upstream provider key (BYOK) configured in the provider account settings. It is removed from the model list.")
    } else if (lower.includes("privacy settings") || lower.includes("guardrail")) {
      out.push("Your account's privacy/data-policy settings block this model. Adjust them in the provider console, or the model stays removed.")
    } else if (lower.includes("retired") || lower.includes("not found")) {
      out.push("The provider no longer offers this model. It is removed from the model list; re-sync will not bring it back.")
    }
  }
  if (out.length === 0 && keyDocs) {
    out.push(`See provider troubleshooting: ${keyDocs.label} — ${keyDocs.url}`)
  }
  return out
}

/**
 * True only when the provider says the model itself doesn't exist (410, or a
 * 404 that says not found / deprecated). OpenRouter also answers 404 for
 * models that exist but are blocked by account settings (privacy/ZDR, BYOK)
 * or are batch-only; those must not be removed.
 */
export function isGoneResponse(httpStatus: number, message: string): boolean {
  if (httpStatus === 410) return true
  if (httpStatus !== 404) return false
  const lower = message.toLowerCase()
  if (/guardrail|data policy|zdr|privacy|byok|endpoint/.test(lower)) return false
  return /not found|does not exist|deprecated|no longer|retired|decommission/.test(lower)
}

/**
 * Only definite answers about the model make it unselectable: "error" (not
 * found, retired, batch-only, blocked, BYOK) and "insufficient_funds". A
 * missing or rejected key, a timeout, a rate limit or a server/network error
 * says nothing about the model, so those stay "unknown" with the reason in
 * errorDetails. "error" hides a model from the picker and drops it from
 * favourites, so a test run without keys must not produce it.
 */
/**
 * The provider says a daily/weekly/monthly allowance is used up ("daily limit
 * reached", "monthly quota exceeded", 429 "…per day…"). Different from a
 * transient rate limit: it stays blocked until the period resets. Requires an
 * explicit period word so a bare "quota exceeded" keeps its billing meaning.
 */
const PERIOD_LIMIT_PATTERNS: readonly RegExp[] = [
  /\b(daily|weekly|monthly)\s+(usage\s+|request\s+|token\s+|message\s+|free\s+)?(limit|quota|cap|allowance|allocation)\b/i,
  /\b(limit|quota|cap|allowance)\b[^.]{0,40}\b(per|for the|this)\s+(day|week|month)\b/i,
  /\b(reached|exceeded|exhausted|used up|hit)\b[^.]{0,40}\b(daily|weekly|monthly)\b/i,
  /\b(daily|weekly|monthly)\b[^.]{0,40}\b(reached|exceeded|exhausted|used up|depleted)\b/i,
]

/**
 * The model exists but the provider only serves it through its own desktop
 * app / first-party client (OAuth "only authorized for use with Claude Code",
 * "only available in the desktop app"), so API calls from here can never work.
 */
const DESKTOP_ONLY_PATTERNS: readonly RegExp[] = [
  /\bonly\s+(be\s+)?(authori[sz]ed|available|supported|permitted|allowed|accessible|usable|works?)\b[^.]{0,60}\b(desktop|native app|official (app|client)|claude code|codex|cli)\b/i,
  /\b(desktop|native)\s+(app|application|client)\b[^.]{0,40}\b(only|required)\b/i,
  /\b(requires?|use)\s+(the\s+)?(official\s+)?(desktop|native)\s+(app|application|client)\b/i,
  /\bnot\s+(available|supported)\s+(via|through|in|over)\s+(the\s+)?api\b/i,
]

/** Which period an allowance message refers to, for the details prefix. */
function limitPeriod(message: string): string {
  const match = message.match(/\b(daily|weekly|monthly|day|week|month)\b/i)
  const word = match?.[1]?.toLowerCase() ?? "usage"
  return ({ day: "daily", week: "weekly", month: "monthly" } as Record<string, string>)[word] ?? word
}

export function classifyError(error: unknown): { status: ModelStatus; details: string; unsupported?: boolean } {
  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()

  // Desktop-app-only models: usable only inside the provider's own client.
  // Kept (not `unsupported`) so the user can see and bulk-remove them.
  if (DESKTOP_ONLY_PATTERNS.some((pattern) => pattern.test(message))) {
    return { status: "error", details: `Desktop app only: ${message}` }
  }

  // Daily/weekly/monthly allowance exhausted: blocked until the period resets.
  if (PERIOD_LIMIT_PATTERNS.some((pattern) => pattern.test(message))) {
    return { status: "insufficient_funds", details: `Usage limit reached (${limitPeriod(message)}): ${message}` }
  }

  // Insufficient funds / billing errors
  if (
    lower.includes("insufficient") ||
    lower.includes("billing") ||
    lower.includes("quota exceeded") ||
    lower.includes("credit") ||
    lower.includes("balance") ||
    lower.includes("payment") ||
    lower.includes("402") ||
    lower.includes("insufficient_funds")
  ) {
    return { status: "insufficient_funds", details: message }
  }
  
  // Rate limited
  if (
    lower.includes("rate limit") ||
    lower.includes("429") ||
    lower.includes("too many requests") ||
    lower.includes("throttle")
  ) {
    return { status: "unknown", details: `Rate limited: ${message}` }
  }
  
  // Exists, but only for batch jobs (OpenRouter ":batch" variants). The model
  // can never be tested or used for chat here, so it is unsupported.
  if (lower.includes("cannot be used with the chat/completions endpoint")) {
    return { status: "error", details: `Batch-only model, not usable for chat: ${message}`, unsupported: true }
  }

  // Exists, but excluded by the account's privacy / data-policy settings.
  if (lower.includes("guardrail") || lower.includes("data policy") || lower.includes("zdr")) {
    return { status: "error", details: `Blocked by your provider privacy settings: ${message}`, unsupported: true }
  }

  // Exists, but needs the user's own upstream key.
  if (lower.includes("byok")) {
    return { status: "error", details: `Needs your own provider key (BYOK): ${message}`, unsupported: true }
  }

  // Model retired by the provider
  if (lower.includes("410") || lower.includes("gone")) {
    return { status: "error", details: `Model retired: ${message}`, unsupported: true }
  }

  // Model not found
  if (
    lower.includes("not found") ||
    lower.includes("does not exist") ||
    lower.includes("404") ||
    lower.includes("model_not_found") ||
    lower.includes("invalid model")
  ) {
    return { status: "error", details: `Model not found: ${message}`, unsupported: true }
  }
  
  // Auth errors
  if (
    lower.includes("unauthorized") ||
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("invalid key") ||
    lower.includes("authentication") ||
    lower.includes("api key") ||
    // OpenRouter's 401 body when no key is sent
    lower.includes("credentials") ||
    // Anthropic's 401 body when no key is sent
    lower.includes("header is required")
  ) {
    return { status: "unknown", details: `Authentication error: ${message}` }
  }
  
  // Timeout (an AbortController abort surfaces as "The operation was aborted.")
  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("etimedout") ||
    lower.includes("aborted")
  ) {
    return { status: "unknown", details: `Timeout: ${message}` }
  }
  
  // Server errors
  if (
    lower.includes("500") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504") ||
    lower.includes("server error") ||
    lower.includes("internal error")
  ) {
    return { status: "unknown", details: `Server error: ${message}` }
  }
  
  // Network errors
  if (
    lower.includes("network") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("fetch failed") ||
    lower.includes("unable to connect")
  ) {
    return { status: "unknown", details: `Network error: ${message}` }
  }
  
  // Unknown error
  return { status: "error", details: message }
}

async function testModelViaOpenAICompatible(options: TestModelOptions): Promise<ModelTestResult> {
  const { providerId, modelId, apiKey, baseUrl, timeoutMs = DEFAULT_TIMEOUT } = options
  const startTime = Date.now()
  
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { "Authorization": `Bearer ${apiKey}` } : {}),
        ...providerHeaders(providerId),
      },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: "user", content: TEST_PROMPT }],
        max_tokens: 10,
        temperature: 0,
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

    // Success
    return {
      providerId,
      modelId,
      status: "available",
      latencyMs,
      testedAt: Date.now(),
    }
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

async function testModelViaAnthropic(options: TestModelOptions): Promise<ModelTestResult> {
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
        max_tokens: 10,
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

    return {
      providerId,
      modelId,
      status: "available",
      latencyMs,
      testedAt: Date.now(),
    }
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

async function testModelViaGoogle(options: TestModelOptions): Promise<ModelTestResult> {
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
        generationConfig: { maxOutputTokens: 10, temperature: 0 },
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

    return {
      providerId,
      modelId,
      status: "available",
      latencyMs,
      testedAt: Date.now(),
    }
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

// Local models can take a long time to load from disk on first use
const OLLAMA_MIN_TIMEOUT = Number(process.env.OLLAMA_TEST_TIMEOUT_MS) || 60_000

async function testOllamaEmbedding(baseUrl: string, modelId: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId, input: "test" }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    return response.ok
  } catch {
    return false
  }
}

async function testModelViaOllama(options: TestModelOptions): Promise<ModelTestResult> {
  const { providerId, modelId, baseUrl = "http://localhost:11434" } = options
  const timeoutMs = Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT, OLLAMA_MIN_TIMEOUT)
  const startTime = Date.now()
  
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
    
    const response = await fetch(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelId,
        prompt: TEST_PROMPT,
        stream: false,
        options: { num_predict: 10, temperature: 0 },
      }),
      signal: controller.signal,
    })
    
    clearTimeout(timeoutId)
    const latencyMs = Date.now() - startTime
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      const errorMessage = errorData.error || `HTTP ${response.status}: ${response.statusText}`
      // Embedding models can't generate text; check them with /api/embed instead
      if (String(errorMessage).includes("does not support generate")) {
        if (await testOllamaEmbedding(baseUrl, modelId, timeoutMs)) {
          return { providerId, modelId, status: "available", latencyMs: Date.now() - startTime, testedAt: Date.now() }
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

    return {
      providerId,
      modelId,
      status: "available",
      latencyMs,
      testedAt: Date.now(),
    }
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

// Env vars checked (in order) after auth.json and opencode.json
const PROVIDER_KEY_ENV: Record<string, string[]> = {
  openrouter: ["OPENROUTER_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  nvidia: ["NVIDIA_API_KEY", "NVIDIA_NIM_API_KEY"],
  nous: ["NOUS_API_KEY"],
  "opencode-go": ["OPENCODE_API_KEY", "OPENCODE_GO_API_KEY"],
}

type ProviderSettings = { apiKey?: string; baseURL?: string }

let settingsCache: { stamp: string; byProvider: Map<string, ProviderSettings> } | null = null

function fileStamp(path: string | null): string {
  if (!path || !existsSync(path)) return "-"
  try {
    return `${path}:${statSync(path).mtimeMs}`
  } catch {
    return "-"
  }
}

function readJson(path: string | null): any {
  if (!path || !existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, "utf-8"))
  } catch {
    return null
  }
}

/** "{env:NAME}" → process.env.NAME; plain strings returned as-is */
function expandEnvRef(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined
  const m = value.match(/^\{env:([A-Za-z0-9_]+)\}$/)
  return m ? process.env[m[1]] || undefined : value
}

/**
 * Per-provider API key and base URL from OpenCode's own files:
 *  - auth.json (where `opencode auth login` stores keys)
 *  - opencode.json provider.<id>.options.{apiKey, baseURL}
 * Re-read only when either file changes.
 */
function loadProviderSettings(): Map<string, ProviderSettings> {
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")
  const authPath = process.env.OPENCODE_AUTH_FILE || join(dataHome, "opencode", "auth.json")
  const configPath = findOpencodeJson()
  const stamp = `${fileStamp(authPath)}|${fileStamp(configPath)}`
  if (settingsCache && settingsCache.stamp === stamp) return settingsCache.byProvider

  const byProvider = new Map<string, ProviderSettings>()
  const auth = readJson(authPath) ?? {}
  for (const [id, entry] of Object.entries<any>(auth)) {
    // Only API-key logins; OAuth tokens need a different auth flow
    if (entry && typeof entry.key === "string") byProvider.set(id, { apiKey: entry.key })
  }
  const config = readJson(configPath) ?? {}
  for (const [id, provider] of Object.entries<any>(config.provider ?? {})) {
    const opts = provider?.options ?? {}
    const current = byProvider.get(id) ?? {}
    byProvider.set(id, {
      apiKey: current.apiKey ?? expandEnvRef(opts.apiKey),
      baseURL: typeof opts.baseURL === "string" ? opts.baseURL : undefined,
    })
  }
  settingsCache = { stamp, byProvider }
  return byProvider
}

function resolveApiKey(providerId: string, apiKey?: string): string | undefined {
  if (apiKey) return apiKey
  const fromFiles = loadProviderSettings().get(providerId)?.apiKey
  if (fromFiles) return fromFiles
  for (const name of PROVIDER_KEY_ENV[providerId] ?? []) {
    const value = process.env[name]
    if (value) return value
  }
  return undefined
}

function resolveBaseUrl(providerId: string, baseUrl?: string): string {
  let url = (baseUrl || loadProviderSettings().get(providerId)?.baseURL || getBaseUrlForProvider(providerId)).replace(/\/+$/, "")
  // OpenCode Go's API lives under /v1 (https://opencode.ai/zen/go/v1)
  if (providerId === "opencode-go" && !url.endsWith("/v1")) url += "/v1"
  return url
}

// OpenCode Go serves Qwen and MiniMax models only in Anthropic /messages format
function usesAnthropicFormat(providerId: string, modelId: string): boolean {
  return providerId === "opencode-go" && /^(qwen|minimax)/i.test(modelId)
}

export async function testModel(rawOptions: TestModelOptions): Promise<ModelTestResult> {
  const options: TestModelOptions = {
    ...rawOptions,
    apiKey: resolveApiKey(rawOptions.providerId, rawOptions.apiKey),
  }
  const { providerId } = options

  // No key for a cloud provider: say so instead of sending a request that can only fail.
  if (!options.apiKey && PROVIDER_KEY_ENV[providerId]) {
    const details =
      `No API key: set ${PROVIDER_KEY_ENV[providerId].join(" or ")}, ` +
      `add provider.${providerId}.options.apiKey to opencode.json, or run \`opencode auth login\``
    return {
      providerId,
      modelId: options.modelId,
      status: "unknown",
      latencyMs: 0,
      errorDetails: details,
      recommendations: buildRecommendations(providerId, "unknown", details),
      testedAt: Date.now(),
    }
  }
  
  // Set testing status immediately
  const testingResult: ModelTestResult = {
    providerId,
    modelId: options.modelId,
    status: "testing",
    latencyMs: 0,
    testedAt: Date.now(),
  }
  
  try {
    let result: ModelTestResult
    
    switch (providerId) {
      case "openrouter":
      case "openai":
      case "nvidia":
      case "nous":
      case "opencode-go":
      case "openrouter-fallback":
      case "ornith":
      case "mlx":
      case "mlx-deepseek": {
        const baseUrl = resolveBaseUrl(providerId, options.baseUrl)
        result = usesAnthropicFormat(providerId, options.modelId)
          ? await testModelViaAnthropic({ ...options, baseUrl })
          : await testModelViaOpenAICompatible({ ...options, baseUrl })
        break
      }
      case "anthropic":
        result = await testModelViaAnthropic(options)
        break
      case "google":
        result = await testModelViaGoogle(options)
        break
      case "ollama":
        result = await testModelViaOllama(options)
        break
      default:
        throw new Error(`Unsupported provider for testing: ${providerId}`)
    }
    
    return result
  } catch (error) {
    return {
      providerId,
      modelId: options.modelId,
      status: "error",
      latencyMs: Date.now() - testingResult.testedAt,
      errorDetails: error instanceof Error ? error.message : String(error),
      testedAt: Date.now(),
    }
  }
}

function getBaseUrlForProvider(providerId: string): string {
  switch (providerId) {
    case "openrouter":
      return "https://openrouter.ai/api/v1"
    case "openai":
      return "https://api.openai.com/v1"
    case "nvidia":
      return "https://integrate.api.nvidia.com/v1"
    case "nous":
      return "https://inference-api.nousresearch.com/v1"
    case "opencode-go":
      return "https://opencode.ai/zen/go/v1"
    case "openrouter-fallback":
      return "http://127.0.0.1:11436/v1"
    case "ornith":
      return "http://127.0.0.1:11435/v1"
    case "mlx":
      return "http://127.0.0.1:8080/v1"
    case "mlx-deepseek":
      return "http://127.0.0.1:8082/v1"
    default:
      return "https://api.openai.com/v1"
  }
}

// Batch test multiple models with concurrency control.
// Ollama models run one at a time in their own lane: loading several local
// models at once makes them all time out.
export async function testModelsBatch(
  options: TestModelOptions[],
  concurrency = 3
): Promise<ModelTestResult[]> {
  const results: ModelTestResult[] = []
  const localQueue = options.filter((o) => o.providerId === "ollama")
  const remoteQueue = options.filter((o) => o.providerId !== "ollama")

  async function worker(queue: TestModelOptions[]): Promise<void> {
    while (queue.length > 0) {
      const option = queue.shift()
      if (!option) break
      results.push(await testModel(option))
    }
  }

  const workers = [
    ...Array.from({ length: Math.min(Math.max(1, concurrency), remoteQueue.length) }, () => worker(remoteQueue)),
    ...(localQueue.length > 0 ? [worker(localQueue)] : []),
  ]
  await Promise.all(workers)

  return results
}
