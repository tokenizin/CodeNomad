/**
 * Row-selection helpers for the Model Sync table (pure, no Solid/DOM).
 * Selection is a set of `rowKey` strings ("providerId/modelId") so it survives
 * poll refreshes that replace the row objects.
 */

import { rowKey, type SyncedModelRow } from "./filter-models"

export type Selection = ReadonlySet<string>

export const EMPTY_SELECTION: Selection = new Set<string>()

export function toggleKey(selection: Selection, key: string): Selection {
  const next = new Set(selection)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

/** "none" | "some" | "all" over the given rows — drives the header checkbox state. */
export function selectionState(selection: Selection, rows: readonly SyncedModelRow[]): "none" | "some" | "all" {
  if (rows.length === 0) return "none"
  let selected = 0
  for (const row of rows) if (selection.has(rowKey(row.providerId, row.modelId))) selected++
  if (selected === 0) return "none"
  return selected === rows.length ? "all" : "some"
}

/** Select every given row, or deselect them all when they are already all selected. */
export function toggleRows(selection: Selection, rows: readonly SyncedModelRow[]): Selection {
  const next = new Set(selection)
  const allSelected = selectionState(selection, rows) === "all"
  for (const row of rows) {
    const key = rowKey(row.providerId, row.modelId)
    if (allSelected) next.delete(key)
    else next.add(key)
  }
  return next
}

/** Drop keys that no longer exist in `rows` (removed, or gone after a refresh). */
export function pruneSelection(selection: Selection, rows: readonly SyncedModelRow[]): Selection {
  if (selection.size === 0) return selection
  const live = new Set(rows.map((row) => rowKey(row.providerId, row.modelId)))
  const next = new Set<string>()
  for (const key of selection) if (live.has(key)) next.add(key)
  return next.size === selection.size ? selection : next
}

/** The rows currently selected, in table order. */
export function selectedRows(selection: Selection, rows: readonly SyncedModelRow[]): SyncedModelRow[] {
  return rows.filter((row) => selection.has(rowKey(row.providerId, row.modelId)))
}
