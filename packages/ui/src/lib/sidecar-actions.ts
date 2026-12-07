import type { SideCar, SideCarActionResult } from "@codenomad/api-types"

export interface SelectionBreakdown {
  /** Selected SideCars that still exist, in list order. */
  selected: SideCar[]
  /** Selected SideCars that are running, so stop/restart can act on them. */
  actionable: SideCar[]
  /** Selected SideCars that are not running and will be skipped. */
  skipped: SideCar[]
}

/**
 * Split the current selection. Ids that no longer exist (deleted meanwhile)
 * are dropped, and only running SideCars are actionable: a stopped one has no
 * process to stop, and CodeNomad cannot launch one.
 */
export function partitionSelection(ordered: SideCar[], selectedIds: ReadonlySet<string>): SelectionBreakdown {
  const selected = ordered.filter((sidecar) => selectedIds.has(sidecar.id))
  return {
    selected,
    actionable: selected.filter((sidecar) => sidecar.status === "running"),
    skipped: selected.filter((sidecar) => sidecar.status !== "running"),
  }
}

export interface ActionOutcome {
  succeeded: SideCarActionResult[]
  failed: SideCarActionResult[]
}

export function splitResults(results: SideCarActionResult[]): ActionOutcome {
  return {
    succeeded: results.filter((result) => result.ok),
    failed: results.filter((result) => !result.ok),
  }
}

/** Keep the ids that failed (so they can be retried) and drop the rest. */
export function selectionAfterAction(
  selectedIds: ReadonlySet<string>,
  attemptedIds: readonly string[],
  outcome: ActionOutcome,
): Set<string> {
  const next = new Set(selectedIds)
  const failedIds = new Set(outcome.failed.map((result) => result.id))
  for (const id of attemptedIds) {
    if (!failedIds.has(id)) next.delete(id)
  }
  return next
}
