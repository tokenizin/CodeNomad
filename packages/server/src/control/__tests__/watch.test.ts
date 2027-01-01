import { describe, expect, it } from "bun:test"
import type { WorkFlag, WorkItem } from "../types"
import { ControlWatch, findingsOf } from "../watch"
import { buildWorkMap, typicalDays, type TaskInput } from "../work-map"

const item = (id: string, flags: WorkFlag[] = [], over: Partial<WorkItem> = {}): WorkItem => ({
  id, tool: "opencode", title: id, project: "app", stage: "building", running: false, flags, dependsOn: [], waitingFor: [], openFiles: 0, ...over,
})

describe("watch", () => {
  const look = (watch: ControlWatch, items: WorkItem[], at = 1) => {
    watch.take(findingsOf({ items, models: [] }), at)
    return watch.alerts().map((alert) => [alert.id, alert.at])
  }

  it("raises what is new and stays, once, and lets go of what is over", () => {
    const watch = new ControlWatch({ read: async () => ({}) as never })
    const old = item("old", ["stale"])
    expect(look(watch, [old])).toEqual([])
    expect(look(watch, [old, item("a", ["slow"])], 2)).toEqual([])
    expect(look(watch, [old, item("a", ["slow", "waitingOn", "needsYou"])], 3)).toEqual([["control:slow:a", 3]])
    expect(look(watch, [old, item("a", ["slow"])], 4)).toEqual([["control:slow:a", 3]])
    expect(look(watch, [item("a")], 5)).toEqual([])
    // It was over and came back, so it is news now.
    look(watch, [old], 6)
    expect(look(watch, [old], 7)).toEqual([["control:stale:old", 7]])
  })

  it("a blip in one look raises nothing", () => {
    const watch = new ControlWatch({ read: async () => ({}) as never })
    for (const flags of [[], ["slow"], [], ["slow"], []] as WorkFlag[][]) expect(look(watch, [item("a", flags)])).toEqual([])
  })

  it("tells a silent model from a silent session", () => {
    const silent = (id: string) => item(id, ["slow"], { running: true, model: "m1" })
    const codes = (items: WorkItem[]) => findingsOf({ items, models: [{ model: "m1", running: 0, total: 0, queued: 0 }] }).map((finding) => finding.code)
    expect(codes([silent("a")])).not.toContain("CONTROL_OUTAGE")
    expect(codes([silent("a"), silent("b")])).toContain("CONTROL_OUTAGE")
    expect(codes([silent("a"), silent("b"), item("c", [], { running: true, model: "m1" })])).not.toContain("CONTROL_OUTAGE")
    expect(findingsOf({ items: [], models: [{ model: "m1", running: 0, total: 0, queued: 2 }] })[0]!.code).toBe("CONTROL_QUEUED")
  })
})

describe("finished and late tasks", () => {
  const now = 1_800_000_000_000
  const DAY = 86_400_000
  const task = (n: number, over: Partial<TaskInput>): TaskInput => ({ taskId: `TASK-2026-12-05-00${n}`, status: "completed", complexity: "standard", createdAt: now - 10 * DAY, hasEvidence: true, ...over })
  const history = [1, 2, 3].map((days, i) => task(i + 1, { completedAt: now - (10 - days) * DAY }))
  const flags = (tasks: TaskInput[], sessions: never[] = []) => {
    const { items } = buildWorkMap({ now, sessions, tasks, tasksProject: "app", git: [], gitOf: new Map() })
    return Object.fromEntries(items.map((entry) => [entry.id.slice(-1), entry.flags]))
  }

  it("says how long a size takes only from enough finished tasks", () => {
    expect(typicalDays(history).get("standard")).toBe(2)
    expect(typicalDays(history.slice(1)).size).toBe(0)
    expect(typicalDays(history.map((entry) => ({ ...entry, completedAt: undefined }))).size).toBe(0)
  })

  it("late is over twice the usual, for begun work only", () => {
    const open = (n: number, days: number, status = "in_progress") => task(n, { status, createdAt: now - days * DAY, updatedAt: now })
    expect(flags([...history, open(4, 3), open(5, 5), open(6, 9, "queued")])).toMatchObject({ 4: [], 5: ["late"], 6: [] })
  })

  it("done without evidence is marked, except for tiny tasks", () => {
    const done = { hasEvidence: false, updatedAt: now - DAY }
    expect(flags([task(7, done), task(8, { ...done, complexity: "tiny" }), task(9, { ...done, complexity: undefined })])).toEqual({ 7: ["noEvidence"], 8: [], 9: [] })
  })
})
