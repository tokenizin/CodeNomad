import { MONITOR_STATES, type MonitorOverview, type MonitorState } from "./monitor-overview.ts"

/** Places on one channel's plate in the 3D view, and so the most sessions it draws. */
export const PLATE_COLUMNS = 10
export const PLATE_ROWS = 6
const PLACES = PLATE_COLUMNS * PLATE_ROWS

export type Slots = ReadonlyMap<string, number>

export interface SceneBlock {
  id: string
  slot: number
  state: MonitorState
  /** A sub-agent: drawn smaller. */
  small: boolean
}

/** Gives every id a place and never moves one that has it, so a session is found where it was. New ones take the first free places, in id order. */
export function assignSlots(before: Slots, ids: readonly string[]): Map<string, number> {
  const slots = new Map(ids.filter((id) => before.has(id)).map((id) => [id, before.get(id)!]))
  const taken = new Set(slots.values())
  let next = 0
  for (const id of ids.filter((id) => !before.has(id)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) {
    while (taken.has(next)) next += 1
    taken.add(next)
    slots.set(id, next)
  }
  return slots
}

/** The sessions of a channel to draw, sub-agents included; the most urgent ones when there are more than fit. */
export function visibleSessions(overview: MonitorOverview, source: string): string[] {
  return [...overview.rows.values()]
    .filter(({ row }) => row.source === source)
    .sort((a, b) => MONITOR_STATES.indexOf(a.own) - MONITOR_STATES.indexOf(b.own))
    .slice(0, PLACES)
    .map(({ row }) => row.id)
}
