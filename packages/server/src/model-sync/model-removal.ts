import { readFileSync, writeFileSync } from "node:fs"
import { findOpencodeJson } from "./opencode-config"
import { log, persistRemovedModels, persistSyncCache, removedModels, syncCache } from "./sync-store"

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
