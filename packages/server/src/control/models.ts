/** How the models in use are loaded: work on each, requests held back, and what Ollama keeps in memory. */
import type { ModelLoad } from "../model-throttle.js"
import type { WorkItem, WorkModel } from "./types.js"

export interface LoadedModel {
  name: string
  bytes: number
}

/** Null when Ollama does not answer. */
export async function readOllama(host: string, fetchImpl: typeof fetch = fetch): Promise<LoadedModel[] | null> {
  try {
    const res = await fetchImpl(`${host}/api/ps`, { signal: AbortSignal.timeout(1500) })
    if (!res.ok) return null
    const { models } = (await res.json()) as { models?: Array<{ name?: string; model?: string; size?: number }> }
    return (models ?? []).flatMap((row) => (row.name || row.model ? [{ name: (row.name || row.model)!, bytes: row.size ?? 0 }] : []))
  } catch {
    return null
  }
}

export function buildModels(
  items: readonly WorkItem[],
  throttle: readonly ModelLoad[],
  loaded: readonly LoadedModel[],
): WorkModel[] {
  const models = new Map<string, WorkModel>()
  const of = (model: string) => models.get(model) ?? models.set(model, { model, running: 0, total: 0 }).get(model)!
  for (const item of items) {
    // A task has its session's model: counting both would count the work twice.
    if (!item.model || item.tool === "nomadworks") continue
    const entry = of(item.model)
    entry.total += 1
    if (item.running) entry.running += 1
  }
  for (const { key, queued, rateLimited } of throttle) {
    const entry = models.get(key.slice(key.indexOf("/") + 1))
    if (!entry) continue
    entry.queued = (entry.queued ?? 0) + queued
    entry.rateLimited = (entry.rateLimited ?? 0) + rateLimited
  }
  for (const { name, bytes } of loaded) of(name).loadedBytes = bytes
  return [...models.values()].sort((a, b) => b.running - a.running || b.total - a.total || a.model.localeCompare(b.model))
}
