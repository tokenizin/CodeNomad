import { readFileSync, existsSync, statSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"
import { findOpencodeJson } from "./opencode-config"
import { getCachedModelMap } from "./sync-store"

// Env vars checked (in order) after auth.json and opencode.json
export const PROVIDER_KEY_ENV: Record<string, string[]> = {
  openrouter: ["OPENROUTER_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  nvidia: ["NVIDIA_API_KEY", "NVIDIA_NIM_API_KEY"],
  nous: ["NOUS_API_KEY"],
  "opencode-go": ["OPENCODE_API_KEY", "OPENCODE_GO_API_KEY"],
  opencode: ["OPENCODE_API_KEY"],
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

export function resolveApiKey(providerId: string, apiKey?: string): string | undefined {
  if (apiKey) return apiKey
  const fromFiles = loadProviderSettings().get(providerId)?.apiKey
  if (fromFiles) return fromFiles
  for (const name of PROVIDER_KEY_ENV[providerId] ?? []) {
    const value = process.env[name]
    if (value) return value
  }
  return undefined
}

export function resolveBaseUrl(providerId: string, baseUrl?: string): string {
  let url = (baseUrl || loadProviderSettings().get(providerId)?.baseURL || getBaseUrlForProvider(providerId)).replace(/\/+$/, "")
  // OpenCode Go's API lives under /v1 (https://opencode.ai/zen/go/v1)
  if (providerId === "opencode-go" && !url.endsWith("/v1")) url += "/v1"
  return url
}

/**
 * The API surface a model is reachable on. OpenCode serves each model on one
 * API (`chat-completions`, `messages`, `responses`, ...) and answers a request
 * on any other with an error, so the synced `apiFormat` (the live list's
 * `recommended_api`) decides the endpoint. Without a synced value, fall back to
 * the old OpenCode Go name heuristic (Qwen/MiniMax via /messages), then to
 * chat-completions, which every other provider here uses.
 */
export function resolveApiFormat(providerId: string, modelId: string): string {
  const synced = getCachedModelMap().get(`${providerId}/${modelId}`)?.apiFormat
  if (synced) return synced
  if (providerId === "opencode-go" && /^(qwen|minimax)/i.test(modelId)) return "messages"
  return "chat-completions"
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
    case "opencode":
      return "https://opencode.ai/zen/v1"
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
