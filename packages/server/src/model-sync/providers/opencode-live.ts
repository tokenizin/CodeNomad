import type { ModelCapabilities } from "../../../../ui/src/types/session"

/**
 * Live model list for the OpenCode-hosted endpoints (OpenCode Zen and OpenCode
 * Go): `GET <base>/models`.
 *
 * Both endpoints answer without a key and return, per model: `type`, the
 * `recommended_api` it is served on, `limit`, `cost.text` and `capabilities`.
 * That makes the live list authoritative for what is actually served today —
 * the models.dev catalog and any hand-kept list lag behind retirements and
 * new releases.
 *
 * Only `type: "chat"` entries are models a coding session can use. The same
 * endpoint also lists embedding, "decision", image, video, realtime and
 * transcription models; sending those a chat request can only fail, so they
 * are dropped here.
 *
 * `apiFormat` (the model's `recommended_api`) matters for testing: a model is
 * reachable only on its own API surface (`chat-completions`, `messages`,
 * `responses`, ...), so the tester picks its endpoint from it.
 */

export interface OpenCodeLiveModel {
  id: string
  name: string
  /** `recommended_api` from the live list, e.g. "chat-completions" | "messages" | "responses". */
  apiFormat: string
  contextLength: number
  inputLength: number
  maxOutputTokens: number
  /** USD per 1M input tokens (the unit models.dev and opencode.json use). */
  inputPricePerMillion: number
  /** USD per 1M output tokens. */
  outputPricePerMillion: number
  capabilities: ModelCapabilities
}

export interface OpenCodeLiveResult {
  /** Chat models the endpoint serves right now, or null when the fetch failed. */
  models: OpenCodeLiveModel[] | null
  /** Human-readable failure reason, or null on success. Never thrown. */
  error: string | null
}

export const DEFAULT_OPENCODE_API_FORMAT = "chat-completions"

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

/** Pure: turn a `/models` response body into the chat models it lists. */
export function parseOpenCodeLiveModels(body: unknown): OpenCodeLiveModel[] {
  const data = record(body).data
  if (!Array.isArray(data)) return []

  const seen = new Set<string>()
  const models: OpenCodeLiveModel[] = []
  for (const raw of data) {
    const entry = record(raw)
    const id = typeof entry.id === "string" ? entry.id : ""
    if (!id || seen.has(id)) continue
    // A missing `type` is treated as chat; every other type is not usable here.
    if (entry.type !== undefined && entry.type !== "chat") continue
    seen.add(id)

    const limit = record(entry.limit)
    const context = num(limit.context)
    const capabilities = record(entry.capabilities)
    const text = record(record(entry.cost).text)
    const inputs = Array.isArray(record(entry.modalities).input)
      ? (record(entry.modalities).input as unknown[]).filter((v): v is string => typeof v === "string")
      : []
    const accepts = (kind: string) => inputs.some((v) => v === kind || v.startsWith(`${kind}/`))

    const apiFormat =
      typeof entry.recommended_api === "string" && entry.recommended_api
        ? entry.recommended_api
        : (Object.keys(record(entry.api))[0] ?? DEFAULT_OPENCODE_API_FORMAT)

    models.push({
      id,
      name: typeof entry.name === "string" && entry.name ? entry.name : id,
      apiFormat,
      contextLength: context,
      inputLength: num(limit.input) || context,
      maxOutputTokens: num(limit.output),
      inputPricePerMillion: num(record(text.input).price),
      outputPricePerMillion: num(record(text.output).price),
      capabilities: {
        tools: record(capabilities.tools).supported === true,
        image: accepts("image"),
        video: accepts("video"),
        reasoning: record(capabilities.reasoning).supported === true,
        audio: accepts("audio"),
        cloud: true,
      },
    })
  }
  return models
}

/**
 * Best-effort fetch of a live list. Never throws: a network error or non-2xx
 * answer is reported through `error` so the caller can fall back to a local
 * list and still record why in `ModelSyncResult.errors[]`.
 */
export async function fetchOpenCodeLiveModels(options: {
  url: string
  apiKey?: string
  label: string
  timeoutMs?: number
}): Promise<OpenCodeLiveResult> {
  const { url, apiKey, label, timeoutMs = 10_000 } = options
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      return {
        models: null,
        error: `${label}: live model list returned ${response.status} ${response.statusText} — using the local fallback list`,
      }
    }
    const models = parseOpenCodeLiveModels(await response.json())
    if (models.length === 0) {
      return { models: null, error: `${label}: live model list was empty — using the local fallback list` }
    }
    return { models, error: null }
  } catch (error) {
    return {
      models: null,
      error: `${label}: live model list failed (${error instanceof Error ? error.message : String(error)}) — using the local fallback list`,
    }
  }
}

export interface TransformedOpenCodeModel {
  id: string
  name: string
  providerId: string
  limit: { context: number; input: number; output: number }
  cost: { input: number; output: number }
  capabilities: ModelCapabilities
  apiFormat: string
}

export function transformOpenCodeLiveModels(providerId: string, models: OpenCodeLiveModel[]): TransformedOpenCodeModel[] {
  return models.map((model) => ({
    id: model.id,
    name: model.name,
    providerId,
    limit: { context: model.contextLength, input: model.inputLength, output: model.maxOutputTokens },
    cost: { input: model.inputPricePerMillion, output: model.outputPricePerMillion },
    capabilities: model.capabilities,
    apiFormat: model.apiFormat,
  }))
}
