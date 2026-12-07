import type { ModelAvailability, ModelCapabilities, ModelStatus } from "../../../ui/src/types/session"
import {
  availabilityFromLegacy,
  blocking,
  emptyAvailability,
  resolveAvailability,
} from "../../../ui/src/lib/model-sync/availability"
import { normalizeAvailability, type AvailabilityHeaders } from "./availability"
import { fetchOpenRouterModels, transformOpenRouterModels } from "./providers/openrouter"
import { getAnthropicModels, transformAnthropicModels } from "./providers/anthropic"
import { getGoogleModels, transformGoogleModels } from "./providers/google"
import { getOpenAIModels, transformOpenAIModels } from "./providers/openai"
import { getNvidiaModels, transformNvidiaModels } from "./providers/nvidia"
import { getNousModels, transformNousModels } from "./providers/nous"
import { fetchOpenCodeGoModels, getOpenCodeGoModels, transformOpenCodeGoModels } from "./providers/opencode-go"
import { getOpenRouterFallbackModels, transformOpenRouterFallbackModels } from "./providers/openrouter-fallback"
import { getOrnithModels, transformOrnithModels } from "./providers/ornith"
import { getMLXModels, transformMLXModels } from "./providers/mlx"
import { getMLXDeepSeekModels, transformMLXDeepSeekModels } from "./providers/mlx-deepseek"
import { fetchOllamaModels } from "./providers/ollama"
import {
  getCloudflareAIGatewayModels,
  transformCloudflareAIGatewayModels,
} from "./providers/cloudflare-ai-gateway"
import {
  getCloudflareWorkersAIModels,
  transformCloudflareWorkersAIModels,
} from "./providers/cloudflare-workers-ai"
import { getDeepInfraModels, probeDeepInfraModels, transformDeepInfraModels } from "./providers/deepinfra"
import { getGroqModels, probeGroqModels, transformGroqModels } from "./providers/groq"
import { getLongCatModels, transformLongCatModels } from "./providers/longcat"
import { getVercelModels, probeVercelModels, transformVercelModels } from "./providers/vercel"
import { getXaiModels, probeXaiModels, transformXaiModels } from "./providers/xai"
import {
  fetchOpencodeLiveModels,
  getOpencodeModels,
  transformOpencodeLiveModels,
  transformOpencodeModels,
} from "./providers/opencode"
import { modelCatalogPath } from "./providers/catalog"
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { homedir } from "node:os"
import { createLogger } from "../logger"

export interface SyncedModel {
  id: string
  name: string
  providerId: string
  limit: { context: number; input: number; output: number }
  cost: { input: number; output: number }
  capabilities: ModelCapabilities
  status: ModelStatus
  lastTested: number
  errorDetails?: string
  source: "config" | "live" | "merged"
  /**
   * API surface the provider serves this model on (`chat-completions`,
   * `messages`, `responses`, ...). Set for the OpenCode endpoints, whose models
   * are each reachable on exactly one API; the tester routes by it.
   */
  apiFormat?: string
  /**
   * When the model's reply to the test prompt last acknowledged it. Set only by
   * a passing model test, cleared by a failing one, kept across re-syncs. The
   * picker offers a model only while this is set.
   */
  verifiedAt?: number
  /** Canonical gating record. Legacy `status` is mirrored, not re-interpreted. */
  availability?: ModelAvailability
}

/** Input shape shared by the model-test results and the configured-model merge. */
interface AvailabilityCarrier {
  status?: ModelStatus
  errorDetails?: string
  availability?: ModelAvailability
  statusCode?: number
  headers?: AvailabilityHeaders
  testedAt?: number
}

/**
 * Derive the availability record for one probe result. An explicit record
 * wins; raw 429/402 headers run through the T2 normalizer; otherwise the legacy
 * status/details bridge (T1) keeps pre-existing rows gating without a
 * migration. The legacy status literal is never rewritten here (SCR §3.2).
 */
function availabilityForResult(result: AvailabilityCarrier, checkedAt: number): ModelAvailability {
  if (result.availability) return result.availability
  if (result.statusCode != null || result.headers) {
    const normalized = normalizeAvailability({
      statusCode: result.statusCode,
      headers: result.headers,
      checkedAt,
    })
    if (normalized.reason !== null || normalized.status === "available") return normalized
  }
  return availabilityFromLegacy(
    { status: result.status, errorDetails: result.errorDetails },
    checkedAt,
  )
}

export interface ModelSyncResult {
  providerId: string
  providerName: string
  models: SyncedModel[]
  added: number
  removed: number
  updated: number
  errors: string[]
}

export interface ProviderConfig {
  id: string
  name: string
  enabled: boolean
  apiKey?: string
  baseUrl?: string
}

// Provider configurations - in production these would come from config
const PROVIDER_CONFIGS: ProviderConfig[] = [
  { id: "openrouter", name: "OpenRouter", enabled: true },
  { id: "anthropic", name: "Anthropic", enabled: true },
  { id: "google", name: "Google Gemini", enabled: true },
  { id: "openai", name: "OpenAI", enabled: true },
  { id: "nvidia", name: "NVIDIA NIM", enabled: true },
  { id: "nous", name: "Nous Research", enabled: true },
  { id: "opencode-go", name: "OpenCode Go", enabled: true },
  { id: "openrouter-fallback", name: "OpenRouter Fallback", enabled: true },
  { id: "ornith", name: "Ornith", enabled: true },
  { id: "mlx", name: "MLX Local", enabled: true },
  { id: "mlx-deepseek", name: "MLX DeepSeek", enabled: true },
  { id: "ollama", name: "Ollama Local", enabled: true },
  { id: "ollama-cloud", name: "Ollama Cloud", enabled: true },
  { id: "cloudflare-ai-gateway", name: "Cloudflare AI Gateway", enabled: true },
  { id: "cloudflare-workers-ai", name: "Cloudflare Workers AI", enabled: true },
  { id: "deepinfra", name: "DeepInfra", enabled: true },
  { id: "groq", name: "Groq", enabled: true },
  { id: "longcat", name: "LongCat", enabled: true },
  { id: "vercel", name: "Vercel AI Gateway", enabled: true },
  { id: "xai", name: "xAI (Grok)", enabled: true },
  // SCR-2026-12-05-001: OpenCode-hosted inference (`source:"api"`). Catalog is
  // the model list; live /models is an availability probe only (TECH_NOTES §2 Q1).
  { id: "opencode", name: "OpenCode", enabled: true },
]

const log = createLogger({ component: "model-sync" })

/**
 * CodeNomad state root. `HOME` is honoured explicitly so tests (and alternate
 * configs) can redirect cache/config files; `homedir()` alone ignores HOME
 * under Bun and would write into the real user home during unit tests.
 */
function configHome(): string {
  return process.env.HOME || homedir()
}

// Cache for model sync results
let syncCache: Map<string, { data: ModelSyncResult; timestamp: number }> = new Map()
const CACHE_TTL = 5 * 60 * 1000 // 5 minutes

// File-based persistence path
const SYNC_CACHE_FILE = join(configHome(), ".config", "codenomad", "model-sync-cache.json")

function getCachedSync(providerId: string): ModelSyncResult | null {
  const cached = syncCache.get(providerId)
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data
  }
  return null
}

function setCachedSync(providerId: string, data: ModelSyncResult): void {
  syncCache.set(providerId, { data, timestamp: Date.now() })
  persistSyncCache()
}

// Persist sync cache to file so it survives server restarts
function persistSyncCache(): void {
  try {
    const dir = join(configHome(), ".config", "codenomad")
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })

    const serialized: Record<string, { data: ModelSyncResult; timestamp: number }> = {}
    for (const [key, value] of syncCache.entries()) {
      serialized[key] = value
    }
    writeFileSync(SYNC_CACHE_FILE, JSON.stringify(serialized, null, 2), "utf-8")
  } catch (error) {
    // Non-fatal — in-memory cache still works
    log.warn(`Could not save model sync cache to ${SYNC_CACHE_FILE}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// Load sync cache from file on startup
function loadSyncCacheFromFile(): void {
  try {
    if (!existsSync(SYNC_CACHE_FILE)) return
    const raw = readFileSync(SYNC_CACHE_FILE, "utf-8")
    const parsed = JSON.parse(raw) as Record<string, { data: ModelSyncResult; timestamp: number }>
    for (const [key, value] of Object.entries(parsed)) {
      syncCache.set(key, value)
    }
  } catch {
    // Non-fatal — start with empty cache
  }
}

// Models the provider said don't exist (404/410). Kept in their own file so
// a re-sync from a static provider list doesn't bring them back.
const REMOVED_MODELS_FILE = join(configHome(), ".config", "codenomad", "model-sync-removed.json")
const removedModels = new Map<string, { reason: string; removedAt: number }>()

function loadRemovedModels(): void {
  try {
    if (!existsSync(REMOVED_MODELS_FILE)) return
    const parsed = JSON.parse(readFileSync(REMOVED_MODELS_FILE, "utf-8")) as Record<string, { reason: string; removedAt: number }>
    for (const [key, value] of Object.entries(parsed)) removedModels.set(key, value)
  } catch (error) {
    log.warn(`Could not read ${REMOVED_MODELS_FILE}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function persistRemovedModels(): void {
  try {
    const dir = join(configHome(), ".config", "codenomad")
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(REMOVED_MODELS_FILE, JSON.stringify(Object.fromEntries(removedModels), null, 2), "utf-8")
    log.info(`Saved ${removedModels.size} removed model(s) to ${REMOVED_MODELS_FILE}`)
  } catch (error) {
    log.warn(`Could not save removed models to ${REMOVED_MODELS_FILE}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Where this server process reads and writes model-sync state */
export function getModelSyncPaths() {
  return { home: configHome(), cacheFile: SYNC_CACHE_FILE, removedFile: REMOVED_MODELS_FILE, pid: process.pid }
}

export function getRemovedModels(): Array<{ key: string; reason: string; removedAt: number }> {
  return Array.from(removedModels.entries()).map(([key, v]) => ({ key, ...v }))
}

// Load on module init
loadSyncCacheFromFile()
loadRemovedModels()

/** "providerId/modelId" keys of every model the user or a test removed. */
export function getRemovedModelKeys(): string[] {
  return Array.from(removedModels.keys())
}

/**
 * Delete model entries from opencode.json (`provider.<id>.models.<modelId>`).
 * Best-effort: a missing/unreadable config is not an error for removal, since
 * the removed-list file already keeps the models out of every synced list.
 * Returns how many entries were deleted.
 */
function removeModelsFromConfig(targets: ReadonlyArray<{ providerId: string; modelId: string }>): number {
  try {
    const configPath = findOpencodeJson()
    if (!configPath) return 0
    const config = JSON.parse(readFileSync(configPath, "utf-8")) as {
      provider?: Record<string, { models?: Record<string, unknown> }>
    }
    let deleted = 0
    for (const { providerId, modelId } of targets) {
      const models = config.provider?.[providerId]?.models
      if (models && Object.prototype.hasOwnProperty.call(models, modelId)) {
        delete models[modelId]
        deleted++
      }
    }
    if (deleted > 0) writeFileSync(configPath, JSON.stringify(config, null, 2), "utf-8")
    return deleted
  } catch (error) {
    log.warn(`Could not remove models from opencode.json: ${error instanceof Error ? error.message : String(error)}`)
    return 0
  }
}

/**
 * Remove models from the model list for good (user action in the Model Sync
 * dialog). Each model is dropped from the sync cache, recorded in the persisted
 * removed list (so re-syncs and test runs never bring it back) and deleted from
 * opencode.json. Clearing the sync cache is the way to restore them.
 */
export function removeSyncedModels(
  targets: ReadonlyArray<{ providerId: string; modelId: string }>,
  reason = "Removed by user",
): { removed: number; alreadyRemoved: number; configRemoved: number } {
  const now = Date.now()
  let removed = 0
  let alreadyRemoved = 0
  const touchedProviders = new Set<string>()
  const seen = new Set<string>()
  const valid: Array<{ providerId: string; modelId: string }> = []

  for (const target of targets) {
    if (!target?.providerId || !target?.modelId) continue
    const key = `${target.providerId}/${target.modelId}`
    if (seen.has(key)) continue
    seen.add(key)
    valid.push(target)

    const entry = syncCache.get(target.providerId)
    const index = entry ? entry.data.models.findIndex((m) => m.id === target.modelId) : -1
    if (entry && index >= 0) {
      entry.data.models.splice(index, 1)
      touchedProviders.add(target.providerId)
    }

    if (removedModels.has(key) && index < 0) {
      alreadyRemoved++
      continue
    }
    if (!removedModels.has(key)) removedModels.set(key, { reason, removedAt: now })
    removed++
  }

  if (touchedProviders.size > 0) persistSyncCache()
  if (removed > 0) persistRemovedModels()
  const configRemoved = removed > 0 ? removeModelsFromConfig(valid) : 0
  return { removed, alreadyRemoved, configRemoved }
}

// ─── Config file persistence: write synced models back to opencode.json ───

/**
 * Find opencode.json by searching upward from process.cwd() and from the
 * compiled server directory. Returns the first match or null.
 *
 * SCR-2026-12-05-001 (T4): a workspace-local `opencode.json` at the workspace
 * root is the preferred persistence target, because it is the file the running
 * engine actually loads for that workspace. `~/starworld/opencode.json` and the
 * compiled-server ancestors are fallbacks only (TECH_NOTES §2 Q2, R3). The
 * workspace root defaults to `process.cwd()` and may be overridden (for tests
 * and for the `persist-and-reload` route).
 */
// ESM module: __dirname doesn't exist here
const MODULE_DIR = dirname(fileURLToPath(import.meta.url))

export function findOpencodeJson(workspaceRoot: string = process.cwd()): string | null {
  const searchDirs = [
    // Workspace-local preference (T4): checked first, but only returned when it
    // actually exists — otherwise we fall through to the shared fallbacks.
    workspaceRoot,
    join(configHome(), "starworld"),
    // From compiled JS: dist/model-sync/service.js → go up 5 levels to starworld root
    join(MODULE_DIR, "..", "..", "..", "..", ".."),
    join(MODULE_DIR, "..", "..", "..", "..", "..", ".."),
  ]
  for (const dir of searchDirs) {
    const candidate = join(dir, "opencode.json")
    if (existsSync(candidate)) return candidate
  }
  return null
}

// D-6: when OpenCode's config parser rejects the additive `availability`
// field, the marker lives in this sidecar file instead. Both locations are
// kept reconciled by persistSyncedModelsToConfig().
export const MODEL_AVAILABILITY_FILE = join(
  configHome(), ".config", "codenomad", "model-availability.json",
)

export interface OpenCodeConfigParserGate {
  /** True when the candidate opencode.json is accepted by OpenCode's parser. */
  accepts(configJson: string): boolean
}

/**
 * Default gate: OpenCode tolerates unknown keys inside model entries, so an
 * additive `availability` object parses as long as its shape is the shared
 * ModelAvailability record. Invalid shapes are rejected and trigger the D-6
 * fallback rather than writing a field OpenCode cannot read.
 */
export const openCodeConfigParserGate: OpenCodeConfigParserGate = {
  accepts(configJson: string): boolean {
    try {
      const parsed = JSON.parse(configJson) as {
        provider?: Record<string, { models?: Record<string, { availability?: unknown }> }>
      }
      for (const provider of Object.values(parsed.provider ?? {})) {
        for (const model of Object.values(provider.models ?? {})) {
          const raw = model.availability
          if (raw == null) continue
          if (typeof raw !== "object" || Array.isArray(raw)) return false
          const record = raw as Record<string, unknown>
          if (!["available", "unavailable", "unknown"].includes(String(record.status))) return false
          if (record.reason !== null && typeof record.reason !== "string") return false
          if (record.checkedAt !== undefined && typeof record.checkedAt !== "number") return false
          if (record.availableAt != null && typeof record.availableAt !== "number") return false
        }
      }
      return true
    } catch {
      return false
    }
  },
}

/**
 * Parser-fixture proof for AV-AC-10: a representative opencode.json carrying
 * the additive field must be accepted by the gate before the config slice
 * closes; a rejecting gate drives the sidecar fallback path.
 */
export function validateAvailabilityConfigFixture(gate: OpenCodeConfigParserGate = openCodeConfigParserGate): boolean {
  const fixture = {
    $schema: "https://opencode.ai/config.json",
    provider: {
      fixture: {
        models: {
          "fixture/model": {
            name: "Fixture",
            availability: {
              status: "unavailable",
              reason: "rate_limited",
              availableAt: 1_800_000_120_000,
              retryAfterMs: 120_000,
              remainingCredits: null,
              checkedAt: 1_800_000_000_000,
              source: "response_429",
            },
          },
        },
      },
    },
  }
  return gate.accepts(JSON.stringify(fixture))
}

function writeModelAvailabilityFallback(map: Record<string, ModelAvailability>): string {
  const dir = join(configHome(), ".config", "codenomad")
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const payload = { version: 1, availability: map }
  writeFileSync(MODEL_AVAILABILITY_FILE, JSON.stringify(payload, null, 2), "utf-8")
  return MODEL_AVAILABILITY_FILE
}

/**
 * Persist synced models back to opencode.json so that OpenCode / NomadWorks
 * agents pick up the latest model lists, context limits, and capabilities.
 *
 * For each provider in the sync cache:
 *  - New models are added
 *  - Existing models get updated limits and capability flags
 *  - Models that were removed from the provider are left untouched (safe merge)
 */
export function persistSyncedModelsToConfig(
  options: { parserGate?: OpenCodeConfigParserGate } = {},
): {
  updated: number
  added: number
  path: string
  availabilityLocation: "opencode.json" | "model-availability.json"
  parserAccepted: boolean
} {
  const parserGate = options.parserGate ?? openCodeConfigParserGate
  const configPath = findOpencodeJson()
  if (!configPath) {
    throw new Error("opencode.json not found — cannot persist synced models")
  }

  const raw = readFileSync(configPath, "utf-8")
  const config = JSON.parse(raw) as {
    provider?: Record<string, {
      models?: Record<string, {
        name?: string
        tool_call?: boolean
        reasoning?: boolean
        attachment?: boolean
        limit?: { context?: number; output?: number; input?: number }
        cost?: { input?: number; output?: number }
        availability?: ModelAvailability
        [key: string]: unknown
      }>
      [key: string]: unknown
    }>
  }

  if (!config.provider) {
    config.provider = {}
  }

  let added = 0
  let updated = 0
  const availabilityMap: Record<string, ModelAvailability> = {}

  for (const result of getCachedSyncResults()) {
    const providerId = result.providerId
    if (!config.provider[providerId]) {
      // SCR-2026-12-05-001 (T4): relaxed skip rule. Skip a provider only when it
      // is absent from the config AND has no resolvable apiKey from env/config.
      // When a key exists, create the provider entry with that key so the
      // synced models are persisted (TECH_NOTES §2 Q2). This fixes the
      // persistence double-break for `source:"api"` providers like `opencode`
      // that model-sync covers but the config did not list.
      const apiKey = resolveProviderApiKey(providerId)
      if (!apiKey) continue
      config.provider[providerId] = { apiKey, models: {} }
    }

    if (!config.provider[providerId].models) {
      config.provider[providerId].models = {}
    }

    const modelsMap = config.provider[providerId].models!

    for (const synced of result.models) {
      const existing = modelsMap[synced.id]
      const cap = synced.capabilities
      const marker = synced.availability && blocking(synced.availability) ? synced.availability : null

      const modelEntry: Record<string, unknown> = {
        name: synced.name,
        tool_call: cap?.tools ?? existing?.tool_call ?? false,
        reasoning: cap?.reasoning ?? existing?.reasoning ?? false,
        attachment: cap?.image ?? existing?.attachment ?? false,
        limit: {
          context: synced.limit?.context ?? existing?.limit?.context ?? 0,
          output: synced.limit?.output ?? existing?.limit?.output ?? 0,
          ...(synced.limit?.input || existing?.limit?.input
            ? { input: synced.limit?.input ?? existing?.limit?.input }
            : {}),
        },
        ...(synced.cost?.input || synced.cost?.output
          ? { cost: { input: synced.cost?.input ?? 0, output: synced.cost?.output ?? 0 } }
          : existing?.cost
            ? { cost: existing.cost }
            : {}),
      }

      // D-1/D-6: additive marker only. A recovered model loses the marker but
      // keeps its entry; `...existing` preserves every other field verbatim.
      const merged: Record<string, unknown> = { ...existing, ...modelEntry }
      if (marker) {
        merged.availability = marker
        availabilityMap[`${providerId}/${synced.id}`] = marker
      } else {
        delete merged.availability
      }

      modelsMap[synced.id] = merged as (typeof modelsMap)[string]
      if (existing) updated++
      else added++
    }
  }

  const candidateJson = JSON.stringify(config, null, 2)
  const parserAccepted = parserGate.accepts(candidateJson)
  let serialized = candidateJson
  if (!parserAccepted) {
    // Keep opencode.json parseable; the sidecar file is now authoritative.
    for (const provider of Object.values(config.provider ?? {})) {
      for (const model of Object.values(provider.models ?? {})) {
        delete (model as Record<string, unknown>).availability
      }
    }
    serialized = JSON.stringify(config, null, 2)
  }
  writeFileSync(configPath, serialized, "utf-8")
  writeModelAvailabilityFallback(availabilityMap)

  return {
    updated,
    added,
    path: configPath,
    availabilityLocation: parserAccepted ? "opencode.json" : "model-availability.json",
    parserAccepted,
  }
}

/**
 * Write model test results into the sync cache so the Model Status table
 * (which polls /api/model-sync/cached) shows the tested status and time.
 * Updates entries even if the provider's cache TTL has expired.
 *
 * Models the provider answered 404/410 for are removed and remembered, unless
 * every tested model from that provider failed that way: that points at a
 * wrong base URL or endpoint, not dead models, so they are kept and flagged.
 * Sets `removed: true` on results whose model was removed.
 */
export function applyModelTestResults(
  results: Array<{
    providerId: string
    modelId: string
    status: ModelStatus
    errorDetails?: string
    testedAt: number
    gone?: boolean
    removed?: boolean
    /**
     * Provider rejects this model outright (not found/retired/batch-only/
     * BYOK/privacy-blocked): delete it from the sync cache and record it in
     * the removed list so re-syncs never re-add or re-test it.
     */
    unsupported?: boolean
    /** The model's reply acknowledged the test prompt (see SyncedModel.verifiedAt). */
    acknowledged?: boolean
    /** Explicit availability record, or raw 429/402 headers to normalize. */
    availability?: ModelAvailability
    statusCode?: number
    headers?: AvailabilityHeaders
  }>
): { applied: number; removed: number } {
  const testedPerProvider = new Map<string, number>()
  const gonePerProvider = new Map<string, number>()
  for (const r of results) {
    if (r.unsupported) continue // endpoint-problem guard counts only probeable models
    testedPerProvider.set(r.providerId, (testedPerProvider.get(r.providerId) ?? 0) + 1)
    if (r.gone) gonePerProvider.set(r.providerId, (gonePerProvider.get(r.providerId) ?? 0) + 1)
  }
  const endpointProblem = (providerId: string) =>
    (gonePerProvider.get(providerId) ?? 0) === (testedPerProvider.get(providerId) ?? 0)

  let applied = 0
  let removed = 0
  const touched = new Set<string>()
  for (const result of results) {
    if (result.status === "testing") continue
    const entry = syncCache.get(result.providerId)
    if (!entry) continue
    const index = entry.data.models.findIndex((m) => m.id === result.modelId)

    // Unsupported models are deleted outright: removed from the cache AND the
    // removed list, so syncAllProviders' `removedModels.has(key) continue`
    // guard keeps them out of every future sync/test run.
    if (result.unsupported) {
      if (index >= 0) entry.data.models.splice(index, 1)
      if (!removedModels.has(`${result.providerId}/${result.modelId}`)) {
        removedModels.set(`${result.providerId}/${result.modelId}`, {
          reason: result.errorDetails || "Unsupported model",
          removedAt: result.testedAt,
        })
      }
      result.removed = true
      removed++
      touched.add(result.providerId)
      continue
    }

    if (index < 0) continue
    touched.add(result.providerId)

    if (result.gone && !endpointProblem(result.providerId)) {
      entry.data.models.splice(index, 1)
      removedModels.set(`${result.providerId}/${result.modelId}`, {
        reason: result.errorDetails || "Not found",
        removedAt: result.testedAt,
      })
      result.removed = true
      removed++
      continue
    }

    const model = entry.data.models[index]
    model.status = result.status
    model.lastTested = result.testedAt
    model.errorDetails = result.status === "available" ? undefined : result.errorDetails
    model.verifiedAt = result.status === "available" && result.acknowledged ? result.testedAt : undefined
    // T3: carry availability beside the unchanged legacy status. A 429 keeps
    // status "unknown" but now carries reason "rate_limited" (AV-AC-9).
    model.availability = availabilityForResult(result, result.testedAt)
    if (result.gone) {
      model.errorDetails = `${result.errorDetails} (every model from this provider failed this way; check its base URL)`
      result.errorDetails = model.errorDetails
    }
    applied++
  }
  if (touched.size > 0) persistSyncCache()
  if (removed > 0) persistRemovedModels()
  return { applied, removed }
}

// Get all cached sync results (for merging into model selector)
export function getCachedSyncResults(): ModelSyncResult[] {
  return Array.from(syncCache.values()).map((v) => v.data)
}

// Build a lookup map of "providerId/modelId" → SyncedModel for quick merging
export function getCachedModelMap(): Map<string, SyncedModel> {
  const map = new Map<string, SyncedModel>()
  for (const result of getCachedSyncResults()) {
    for (const model of result.models) {
      map.set(`${result.providerId}/${model.id}`, model)
    }
  }
  return map
}

/**
 * Resolve a provider's models.
 *
 * `warnings` collects non-fatal problems (e.g. a live availability probe that
 * failed); the caller forwards them into `ModelSyncResult.errors[]` so a broken
 * key degrades the sync instead of aborting it.
 */
async function fetchProviderModels(
  config: ProviderConfig,
  warnings: string[] = [],
): Promise<SyncedModel[]> {
  const providerId = config.id
  
  try {
    let models: SyncedModel[] = []
    
    switch (providerId) {
      case "openrouter": {
        const rawModels = await fetchOpenRouterModels(config.apiKey)
        models = transformOpenRouterModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "live" }))
        break
      }
      case "anthropic": {
        const rawModels = getAnthropicModels()
        models = transformAnthropicModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "google": {
        const rawModels = getGoogleModels()
        models = transformGoogleModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "openai": {
        const rawModels = getOpenAIModels()
        models = transformOpenAIModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "nvidia": {
        const rawModels = getNvidiaModels()
        models = transformNvidiaModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "nous": {
        const rawModels = getNousModels()
        models = transformNousModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "opencode-go": {
        // Live list first; on failure `getOpenCodeGoModels()` is the offline snapshot.
        const live = await fetchOpenCodeGoModels(config.apiKey)
        if (live.error) warnings.push(live.error)
        const source = live.models ? "live" : "config"
        models = transformOpenCodeGoModels(getOpenCodeGoModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source }))
        break
      }
      case "openrouter-fallback": {
        const rawModels = getOpenRouterFallbackModels()
        models = transformOpenRouterFallbackModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "ornith": {
        const rawModels = getOrnithModels()
        models = transformOrnithModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "mlx": {
        const rawModels = getMLXModels()
        models = transformMLXModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "mlx-deepseek": {
        const rawModels = getMLXDeepSeekModels()
        models = transformMLXDeepSeekModels(rawModels).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "ollama": {
        const rawModels = await fetchOllamaModels(config.baseUrl)
        models = rawModels.map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "live" }))
        break
      }
      case "ollama-cloud": {
        // Public Ollama catalog — no shared tunnel host and no API key.
        const rawModels = await fetchOllamaModels("https://api.ollama.com", "ollama-cloud")
        models = rawModels.map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "live" }))
        break
      }
      // The seven providers below take their model list from the models.dev
      // catalog (`providers/catalog.ts`). The four marked "probe" also call the
      // provider's /models endpoint, but only to detect reachability: the
      // endpoint returns ids without limits/cost/capabilities, so the catalog
      // stays authoritative. A failed probe is reported, never thrown.
      case "cloudflare-ai-gateway": {
        models = transformCloudflareAIGatewayModels(getCloudflareAIGatewayModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "cloudflare-workers-ai": {
        models = transformCloudflareWorkersAIModels(getCloudflareWorkersAIModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "deepinfra": {
        const probe = await probeDeepInfraModels()
        if (probe.error) warnings.push(probe.error)
        models = transformDeepInfraModels(getDeepInfraModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "groq": {
        const probe = await probeGroqModels()
        if (probe.error) warnings.push(probe.error)
        models = transformGroqModels(getGroqModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "longcat": {
        models = transformLongCatModels(getLongCatModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "vercel": {
        const probe = await probeVercelModels()
        if (probe.error) warnings.push(probe.error)
        models = transformVercelModels(getVercelModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "xai": {
        const probe = await probeXaiModels()
        if (probe.error) warnings.push(probe.error)
        models = transformXaiModels(getXaiModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
        break
      }
      case "opencode": {
        // The live list is authoritative (limits/cost/capabilities/API per model);
        // the models.dev catalog is only the fallback when the endpoint is down.
        const live = await fetchOpencodeLiveModels(config.apiKey)
        if (live.models) {
          models = transformOpencodeLiveModels(live.models).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "live" }))
        } else {
          if (live.error) warnings.push(live.error)
          models = transformOpencodeModels(getOpencodeModels()).map((m) => ({ ...m, status: "unknown" as ModelStatus, lastTested: 0, source: "config" }))
          if (models.length === 0) {
            warnings.push(`OpenCode: no models — the live list is unreachable and the local catalog (${modelCatalogPath()}) is missing or has no "opencode" provider`)
          }
        }
        break
      }
      default:
        throw new Error(`Unknown provider: ${providerId}`)
    }
    
    return models
  } catch (error) {
    throw new Error(`Failed to fetch models for ${providerId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function syncProviderModels(
  providerId: string,
  configuredModels: Array<{
    id: string
    name: string
    limit?: { context?: number; input?: number; output?: number }
    cost?: { input?: number; output?: number }
    capabilities?: ModelCapabilities
    status?: ModelStatus
    lastTested?: number
    errorDetails?: string
    availability?: ModelAvailability
  }>
): Promise<ModelSyncResult> {
  const cached = getCachedSync(providerId)
  if (cached) return cached
  
  const config = PROVIDER_CONFIGS.find((c) => c.id === providerId)
  if (!config || !config.enabled) {
    return {
      providerId,
      providerName: config?.name || providerId,
      models: [],
      added: 0,
      removed: 0,
      updated: 0,
      errors: [`Provider ${providerId} not found or disabled`],
    }
  }
  
  const errors: string[] = []
  let added = 0
  let removed = 0
  let updated = 0
  
  try {
    const liveModels = await fetchProviderModels(config, errors)
    // A provider that yields nothing must say so; otherwise it silently vanishes from the UI.
    if (liveModels.length === 0 && errors.length === 0) {
      errors.push(`${config.name}: provider returned no models`)
    }
    
    // Create a map of configured models for comparison
    const configuredMap = new Map(configuredModels.map((m) => [`${providerId}/${m.id}`, m]))
    const liveMap = new Map(liveModels.map((m) => [`${providerId}/${m.id}`, m]))
    // Previous results (even if the TTL expired) so a re-sync keeps test status
    const previousMap = new Map(
      (syncCache.get(providerId)?.data.models ?? []).map((m) => [`${providerId}/${m.id}`, m])
    )
    
    // Merge: keep configured models, add new live models, mark removed
    const mergedModels: SyncedModel[] = []
    
    // Process live models
    for (const liveModel of liveModels) {
      const key = `${providerId}/${liveModel.id}`
      if (removedModels.has(key)) continue
      const configured = configuredMap.get(key)
      
      if (configured) {
        // Model exists in both - merge, preserving configured status/tested info
        mergedModels.push({
          ...liveModel,
          status: configured.status || "unknown",
          lastTested: configured.lastTested || 0,
          errorDetails: configured.errorDetails,
          // Only a server-side test verifies a model; client-supplied status never does.
          verifiedAt: previousMap.get(key)?.verifiedAt,
          source: "merged",
          // T3: never reset a blocked model to bare "unknown" on re-sync.
          availability: resolveAvailability(undefined, configured, Date.now()),
        })
        updated++
      } else {
        const previous = previousMap.get(key)
        if (previous) {
          // Known from an earlier sync - keep its last test result
          mergedModels.push({
            ...liveModel,
            status: previous.status || "unknown",
            lastTested: previous.lastTested || 0,
            errorDetails: previous.errorDetails,
            verifiedAt: previous.verifiedAt,
            // T3: previousMap is the other half of the re-sync preservation.
            availability: resolveAvailability(undefined, previous, Date.now()),
          })
          updated++
        } else {
          // New model from live
          mergedModels.push({
            ...liveModel,
            status: "unknown",
            lastTested: 0,
            source: "live",
            // No data is never unavailability (D-2 / AV-AC-8).
            availability: liveModel.availability ?? emptyAvailability(Date.now()),
          })
          added++
        }
      }
    }
    
    // Check for removed models (in config but not in live)
    for (const [key, configured] of configuredMap) {
      if (!liveMap.has(key) && !removedModels.has(key)) {
        // Model was removed from provider
        mergedModels.push({
          ...configured,
          providerId: providerId as string,
          limit: {
            context: configured.limit?.context ?? 0,
            input: configured.limit?.input ?? 0,
            output: configured.limit?.output ?? 0,
          },
          cost: {
            input: configured.cost?.input ?? 0,
            output: configured.cost?.output ?? 0,
          },
          status: "error" as ModelStatus,
          errorDetails: "Model no longer available from provider",
          availability: availabilityFromLegacy({ status: "error" }, Date.now()),
          source: "config",
          // NOTE (T8, SCR-2026-12-05-001): The `("unknown" as unknown as
          // ModelCapabilities)` cast is a pre-existing type escape retained
          // deliberately. `SyncedModel.capabilities` is non-optional, so simply
          // dropping the fallback would not typecheck without widening the
          // interface (ripple into `catalog-enrich.ts` Pick), and an empty
          // `{tools:false,...}` fallback would change runtime behavior
          // (`cap?.tools` would become `false` instead of `undefined`, altering
          // the `?? existing?.tool_call ?? false` fall-through in
          // `persistSyncedModelsToConfig`). The string "unknown" is not a valid
          // `ModelCapabilities`, but every downstream consumer reads it via
          // optional chaining (`cap?.tools` → undefined for a string) or casts
          // it to `Record<string, boolean>` (`routes.ts:148`) where the UI
          // `cacheCapabilitiesFromRecord` treats a non-object as "no known
          // flags" → undefined. So the runtime behavior is identical to
          // `undefined`, which is what the picker merge receives. This cast is
          // out of the picker capability path (it is on the server-side
          // removed-model branch, not the UI merge) and is tracked for a future
          // SCR that can widen `SyncedModel.capabilities` to optional safely.
          capabilities: configured.capabilities || ("unknown" as unknown as ModelCapabilities),
          lastTested: configured.lastTested ?? 0,
        })
        removed++
      }
    }
    
    const result: ModelSyncResult = {
      providerId,
      providerName: config.name,
      models: mergedModels,
      added,
      removed,
      updated,
      errors,
    }
    
    setCachedSync(providerId, result)
    return result
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
    return {
      providerId,
      providerName: config.name,
      models: configuredModels.map((m) => ({  ...m,
        providerId,
        status: "error" as ModelStatus,
        errorDetails: error instanceof Error ? error.message : String(error),
        availability: availabilityFromLegacy({ status: "error" }, Date.now()),
        lastTested: Date.now(),
        source: "config",
      }) as SyncedModel),
      added: 0,
      removed: 0,
      updated: 0,
      errors,
    }
  }
}

export async function syncAllProviders(
  configuredProviders: Array<{
    id: string
    name: string
    models: Array<{
      id: string
      name: string
      limit?: { context?: number; input?: number; output?: number }
      cost?: { input?: number; output?: number }
      capabilities?: ModelCapabilities
      status?: ModelStatus
      lastTested?: number
      errorDetails?: string
      availability?: ModelAvailability
    }>
  }>
): Promise<ModelSyncResult[]> {
  // If no providers passed, sync ALL built-in providers
  const providersToSync = configuredProviders.length > 0
    ? configuredProviders
    : PROVIDER_CONFIGS.map((c) => ({ id: c.id, name: c.name, models: [] }))

  const results = await Promise.all(
    providersToSync.map((provider) =>
      syncProviderModels(provider.id, provider.models).catch((error) => ({
        providerId: provider.id,
        providerName: provider.name,
        models: provider.models.map((m) => ({
          ...m,
          providerId: provider.id,
          limit: {
            context: m.limit?.context ?? 0,
            input: m.limit?.input ?? 0,
            output: m.limit?.output ?? 0,
          },
          cost: {
            input: m.cost?.input ?? 0,
            output: m.cost?.output ?? 0,
          },
          status: "error" as ModelStatus,
          errorDetails: error instanceof Error ? error.message : String(error),
          availability: availabilityFromLegacy({ status: "error" }, Date.now()),
          lastTested: Date.now(),
          source: "config" as const,
        })),
        added: 0,
        removed: 0,
        updated: 0,
        errors: [error instanceof Error ? error.message : String(error)],
      }))
    )
  )
  return results as ModelSyncResult[]
}

export function clearSyncCache(): void {
  syncCache.clear()
  persistSyncCache()
  // Clearing the cache also brings back models removed after a 404/410
  removedModels.clear()
  persistRemovedModels()
}

export function getProviderConfigs(): ProviderConfig[] {
  return PROVIDER_CONFIGS
}

/**
 * Env-var names that hold each provider's API key. Providers whose key follows
 * the `${ID_UPPER}_API_KEY` convention are omitted — the fallback below covers
 * them. Only providers whose env var deviates from the convention are listed
 * explicitly (verified against the provider implementations).
 */
const PROVIDER_API_KEY_ENV: Record<string, string> = {
  opencode: "OPENCODE_API_KEY",
  vercel: "AI_GATEWAY_API_KEY",
}

/**
 * Resolve an API key for a provider from (1) the provider config's `apiKey`
 * field, then (2) a known env-var name, then (3) the conventional
 * `${PROVIDER_ID_UPPER}_API_KEY` env var. Returns `undefined` when no key is
 * resolvable — callers (the relaxed skip rule in `persistSyncedModelsToConfig`)
 * treat that as "skip this provider" so we never inject a half-specified entry
 * (TECH_NOTES §2 Q2).
 */
export function resolveProviderApiKey(providerId: string): string | undefined {
  const config = PROVIDER_CONFIGS.find((c) => c.id === providerId)
  if (config?.apiKey) return config.apiKey
  const envVar =
    PROVIDER_API_KEY_ENV[providerId] ??
    `${providerId.toUpperCase().replace(/-/g, "_")}_API_KEY`
  return process.env[envVar]
}