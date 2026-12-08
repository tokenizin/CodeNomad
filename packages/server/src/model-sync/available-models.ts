/**
 * The "available models" mapping: for each provider, models that passed a
 * prompt test, plus models whose latest probe was only slow/transient
 * (timeout, network, rate limit). Those delays are not evidence the model
 * cannot answer (local warm-up, brief network blips).
 *
 * Models that are not in the list, and why:
 *  - removed: the provider said the model is unavailable / not supported / gone
 *    (`Upstream request failed: Model is unavailable.` and variants). They are
 *    deleted from the sync cache and never retested.
 *  - key rejected: the provider refused the API key, so nothing about the model
 *    is known. They are not retested until the key is changed.
 *  - not verified: no key, no tester for the provider/API, empty/wrong reply,
 *    server error, …
 *
 * Pure over its inputs so it unit-tests without a server; the route and the
 * batch handler feed it the sync cache, removed list and key rejections.
 */

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { homedir } from "node:os"
import { isSlowOrTransientProbeFailure } from "../../../ui/src/lib/model-sync/inconclusive-probe"

export interface AvailableModelEntry {
  id: string
  name: string
  /** API surface the model is served on, when the provider reports one. */
  apiFormat?: string
}

export interface ProviderAvailability {
  providerId: string
  providerName: string
  available: AvailableModelEntry[]
  counts: {
    /** Models currently in the sync cache for the provider. */
    synced: number
    available: number
    /** Deleted after the provider said the model is unavailable / not supported / gone. */
    removed: number
    /** Still listed, but the last test failed (status error / insufficient_funds). */
    failed: number
    /** Unknown or never tested: no key, no tester, empty/wrong reply, server error, key rejected... */
    notVerified: number
  }
  /** Set while the provider's API key is rejected; models are not retested until it changes. */
  keyRejection?: { reason: string; rejectedAt: number }
}

export interface AvailableModelsMapping {
  generatedAt: number
  /** providerId → available model ids. Providers with none are left out. */
  map: Record<string, string[]>
  providers: ProviderAvailability[]
}

interface SyncResultLike {
  providerId: string
  providerName: string
  models: Array<{ id: string; name: string; status: string; apiFormat?: string; errorDetails?: string }>
}

function isListedAvailable(model: SyncResultLike["models"][number]): boolean {
  if (model.status === "available") return true
  return model.status === "unknown" && isSlowOrTransientProbeFailure(model.errorDetails)
}

export function buildAvailableModelsMapping(input: {
  results: readonly SyncResultLike[]
  removed: ReadonlyArray<{ key: string }>
  keyRejections: ReadonlyArray<{ providerId: string; reason: string; rejectedAt: number }>
  now?: number
}): AvailableModelsMapping {
  const removedPerProvider = new Map<string, number>()
  for (const { key } of input.removed) {
    const providerId = key.slice(0, Math.max(0, key.indexOf("/")))
    if (providerId) removedPerProvider.set(providerId, (removedPerProvider.get(providerId) ?? 0) + 1)
  }
  const rejections = new Map(input.keyRejections.map((r) => [r.providerId, r]))

  const providers: ProviderAvailability[] = input.results.map((result) => {
    const available: AvailableModelEntry[] = result.models
      .filter(isListedAvailable)
      .map((m) => ({ id: m.id, name: m.name, ...(m.apiFormat ? { apiFormat: m.apiFormat } : {}) }))
      .sort((a, b) => a.id.localeCompare(b.id))
    const failed = result.models.filter((m) => m.status === "error" || m.status === "insufficient_funds").length
    const rejection = rejections.get(result.providerId)
    return {
      providerId: result.providerId,
      providerName: result.providerName,
      available,
      counts: {
        synced: result.models.length,
        available: available.length,
        removed: removedPerProvider.get(result.providerId) ?? 0,
        failed,
        notVerified: result.models.length - available.length - failed,
      },
      ...(rejection ? { keyRejection: { reason: rejection.reason, rejectedAt: rejection.rejectedAt } } : {}),
    }
  })

  const map: Record<string, string[]> = {}
  for (const provider of providers) {
    if (provider.available.length > 0) map[provider.providerId] = provider.available.map((m) => m.id)
  }
  return { generatedAt: input.now ?? Date.now(), map, providers }
}

export function availableModelsFile(): string {
  return join(process.env.HOME || homedir(), ".config", "codenomad", "model-sync-available.json")
}

/** Persist the mapping next to the sync cache; failures are non-fatal (returns null). */
export function writeAvailableModelsFile(mapping: AvailableModelsMapping, file: string = availableModelsFile()): string | null {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(mapping, null, 2), "utf-8")
    return file
  } catch {
    return null
  }
}
