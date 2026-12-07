import type { SideCar, SideCarActionResult } from "@codenomad/api-types"

export interface SelectionBreakdown {
  /** Selected SideCars that still exist, in list order. */
  selected: SideCar[]
  /** Start acts on stopped SideCars that have a start command to run. */
  startable: SideCar[]
  /** Stop acts on running SideCars only: a stopped one has no process to stop. */
  stoppable: SideCar[]
  /** Restart acts on running SideCars, and on stopped ones that have a start command to launch. */
  restartable: SideCar[]
  /** Selected SideCars neither action can touch (stopped, no start command). */
  skipped: SideCar[]
}

/**
 * Split the current selection by what each action can do. Ids that no longer
 * exist (deleted meanwhile) are dropped.
 */
export function partitionSelection(ordered: SideCar[], selectedIds: ReadonlySet<string>): SelectionBreakdown {
  const selected = ordered.filter((sidecar) => selectedIds.has(sidecar.id))
  const running = (sidecar: SideCar) => sidecar.status === "running"
  const restartable = selected.filter((sidecar) => running(sidecar) || Boolean(sidecar.startCommand))
  return {
    selected,
    startable: selected.filter((sidecar) => !running(sidecar) && Boolean(sidecar.startCommand)),
    stoppable: selected.filter(running),
    restartable,
    skipped: selected.filter((sidecar) => !running(sidecar) && !sidecar.startCommand),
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
