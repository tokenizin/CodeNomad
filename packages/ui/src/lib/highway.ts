import type { WorkFlag, WorkItem, WorkOverlap, WorkStage } from "@codenomad/api-types"
import { assignSlots, type Slots } from "./monitor-slots.ts"

/** Mistro Control's highway: a road per project, from idea to done, with each piece of work standing where it has got to. */
export const WORK_STAGES: readonly WorkStage[] = ["idea", "planned", "building", "review", "done"]

/** Most urgent first. */
export const WORK_STATES = ["needsYou", "stuck", "risk", "working", "quiet"] as const
export type WorkState = (typeof WORK_STATES)[number]

/** Every flag has its state here. `waitingOn` is no fault: the work waits its turn. */
const STATE_OF: Record<WorkFlag, WorkState> = {
  needsYou: "needsYou",
  blocked: "stuck",
  failed: "stuck",
  overlap: "risk",
  outOfOrder: "risk",
  slow: "risk",
  stale: "risk",
  late: "risk",
  unmerged: "risk",
  noEvidence: "risk",
  drift: "risk",
  waitingOn: "quiet",
}

export function workState(item: Pick<WorkItem, "flags" | "running">): WorkState {
  const states = [...item.flags.map((flag) => STATE_OF[flag]), item.running ? ("working" as const) : ("quiet" as const)]
  return WORK_STATES.find((state) => states.includes(state))!
}

export type WorkFilter = { state: WorkState } | { flag: "waitingOn" } | { stage: "done" } | { model: string }

export function matches(item: WorkItem, filter: WorkFilter | null): boolean {
  if (!filter) return true
  if ("state" in filter) return workState(item) === filter.state
  if ("flag" in filter) return item.flags.includes(filter.flag)
  if ("stage" in filter) return item.stage === filter.stage
  return item.model === filter.model
}

export const sameFilter = (a: WorkFilter | null, b: WorkFilter | null) => JSON.stringify(a) === JSON.stringify(b)

/** Work that needs a look, the most urgent first. */
export function attention(items: readonly WorkItem[]): WorkItem[] {
  const rank = (item: WorkItem) => WORK_STATES.indexOf(workState(item))
  return items.filter((item) => rank(item) <= WORK_STATES.indexOf("risk")).sort((a, b) => rank(a) - rank(b))
}

/** Places in one stage of one road, and how many roads are drawn. */
export const STAGE_COLUMNS = 5
export const STAGE_ROWS = 3
export const MAX_ROADS = 8
const PLACES = STAGE_COLUMNS * STAGE_ROWS

export interface HighwayBlock {
  id: string
  /** Along the road, in places from its start. */
  column: number
  row: number
  state: WorkState
  running: boolean
}
export interface HighwayRoad {
  project: string
  blocks: HighwayBlock[]
}
export interface HighwayLink {
  a: string
  b: string
  kind: WorkOverlap["kind"] | "dependsOn"
}
export interface Highway {
  roads: HighwayRoad[]
  links: HighwayLink[]
  /** Work that did not fit. It is in the flat view. */
  hidden: number
}

export const byProject = (items: readonly WorkItem[]): Map<string, WorkItem[]> => {
  const projects = new Map<string, WorkItem[]>()
  for (const item of items) projects.set(item.project, [...(projects.get(item.project) ?? []), item])
  // By name, so a road keeps its place whatever happens on it.
  return new Map([...projects].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })))
}

/** Lays out the roads. Keeps the places it gave: work moves only when it gets to another stage. */
export function highwayBuilder() {
  let places = new Map<string, Slots>()
  return (items: readonly WorkItem[], overlaps: readonly WorkOverlap[]): Highway => {
    const urgency = (rows: readonly WorkItem[]) => Math.min(...rows.map((item) => WORK_STATES.indexOf(workState(item))))
    const projects = byProject(items)
    const drawn = new Set([...projects].sort(([, a], [, b]) => urgency(a) - urgency(b)).slice(0, MAX_ROADS).map(([project]) => project))
    const next = new Map<string, Slots>()
    const roads = [...projects].filter(([project]) => drawn.has(project)).map(([project, rows]): HighwayRoad => {
      const blocks = WORK_STAGES.flatMap((stage, index) => {
        const here = new Map(rows.filter((item) => item.stage === stage).sort((a, b) => urgency([a]) - urgency([b])).slice(0, PLACES).map((item) => [item.id, item]))
        const key = `${project}\0${stage}`
        const slots = assignSlots(places.get(key) ?? new Map(), [...here.keys()])
        next.set(key, slots)
        return [...slots].map(([id, slot]) => ({
          id,
          // Side by side first: blocks behind each other would hide.
          column: index * STAGE_COLUMNS + (slot % STAGE_COLUMNS),
          row: Math.floor(slot / STAGE_COLUMNS),
          state: workState(here.get(id)!),
          running: here.get(id)!.running,
        }))
      })
      return { project, blocks }
    })
    places = next
    const shown = new Set(roads.flatMap((road) => road.blocks.map((block) => block.id)))
    const links = [
      ...overlaps.map(({ a, b, kind }) => ({ a, b, kind })),
      ...items.flatMap((item) => item.dependsOn.map((on) => ({ a: on, b: item.id, kind: "dependsOn" as const }))),
    ].filter((link) => shown.has(link.a) && shown.has(link.b))
    return { roads, links, hidden: items.length - shown.size }
  }
}

/** Mistro Control's alerts that were not there before; none while nothing is known yet, as when the app opens. */
export function newControlAlerts<T extends { id: string }>(alerts: readonly T[], before: ReadonlySet<string> | null): T[] {
  return before ? alerts.filter(({ id }) => id.startsWith("control:") && !before.has(id)) : []
}
