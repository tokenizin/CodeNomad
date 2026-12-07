/**
 * View-state helpers for the collapsible provider groups in the Model Sync
 * table, plus the "provider returned nothing" notes.
 *
 * Pure functions over plain sets/arrays (no Solid / DOM), so they unit-test
 * with `node:test` like the rest of this folder. Collapse state is a set of
 * provider ids: absent = expanded, so a provider seen for the first time
 * (e.g. after a re-sync) always starts open.
 */

import type { ProviderGroup } from "./filter-models"

export function toggleCollapsed(collapsed: ReadonlySet<string>, providerId: string): Set<string> {
  const next = new Set(collapsed)
  if (!next.delete(providerId)) next.add(providerId)
  return next
}

/** Collapse every group currently shown; groups hidden by a filter keep their state. */
export function collapseGroups(collapsed: ReadonlySet<string>, groups: readonly ProviderGroup[]): Set<string> {
  const next = new Set(collapsed)
  for (const group of groups) next.add(group.providerId)
  return next
}

/** Expand every group currently shown; groups hidden by a filter keep their state. */
export function expandGroups(collapsed: ReadonlySet<string>, groups: readonly ProviderGroup[]): Set<string> {
  const next = new Set(collapsed)
  for (const group of groups) next.delete(group.providerId)
  return next
}

/** True when there is at least one group and all of them are collapsed. */
export function allGroupsCollapsed(collapsed: ReadonlySet<string>, groups: readonly ProviderGroup[]): boolean {
  return groups.length > 0 && groups.every((group) => collapsed.has(group.providerId))
}

export interface EmptyProviderNote {
  providerId: string
  providerName: string
  /** First error the sync recorded for the provider; "" when it recorded none. */
  reason: string
}

/**
 * Providers whose sync produced no models. They have no rows, so without a note
 * they vanish from the table and the user cannot tell "not synced" from
 * "synced nothing, and here is why".
 */
export function emptyProviderNotes(results: readonly unknown[] | null | undefined): EmptyProviderNote[] {
  const notes: EmptyProviderNote[] = []
  for (const r of results ?? []) {
    const result = r as { providerId?: unknown; providerName?: unknown; models?: unknown; errors?: unknown }
    if (Array.isArray(result?.models) && result.models.length > 0) continue
    const providerId = String(result?.providerId ?? "")
    if (!providerId) continue
    const errors = Array.isArray(result.errors) ? result.errors : []
    notes.push({
      providerId,
      providerName: String(result.providerName ?? providerId),
      reason: errors.length > 0 ? String(errors[0]) : "",
    })
  }
  return notes
}
