import assert from "node:assert/strict"
import { describe, it as test } from "node:test"
import type { WorkItem } from "@codenomad/api-types"
import { newControlAlerts, MAX_ROADS, STAGE_COLUMNS, STAGE_ROWS, attention, highwayBuilder, matches, workState } from "./highway.ts"

const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, tool: "opencode", title: id, project: "app", stage: "building", running: false, flags: [], dependsOn: [], waitingFor: [], openFiles: 0, ...over,
})
const at = (highway: ReturnType<ReturnType<typeof highwayBuilder>>, id: string) => {
  const block = highway.roads.flatMap((road) => road.blocks).find((entry) => entry.id === id)!
  return [block.column, block.row]
}

describe("highway", () => {
  test("the most urgent flag decides, and waiting for a turn is no fault", () => {
    assert.equal(workState(item("a", { running: true, flags: ["overlap", "needsYou"] })), "needsYou")
    assert.equal(workState(item("a", { running: true, flags: ["overlap"] })), "risk")
    assert.equal(workState(item("a", { running: true })), "working")
    assert.equal(workState(item("a", { flags: ["waitingOn"] })), "quiet")
    assert.deepEqual(attention([item("q", { flags: ["waitingOn"] }), item("r", { flags: ["stale"] }), item("n", { flags: ["needsYou"] })]).map(({ id }) => id), ["n", "r"])
  })

  test("work keeps its place until it gets to another stage", () => {
    const build = highwayBuilder()
    const first = build([item("a"), item("b"), item("c")], [])
    assert.deepEqual(at(first, "b"), [2 * STAGE_COLUMNS + 1, 0])
    const second = build([item("0"), item("c"), item("b", { stage: "review" })], [])
    assert.deepEqual(at(second, "c"), at(first, "c"))
    assert.deepEqual(at(second, "b"), [3 * STAGE_COLUMNS, 0])
  })

  test("a crowded map keeps what is urgent and counts the rest", () => {
    const crowd = Array.from({ length: STAGE_COLUMNS * STAGE_ROWS + 4 }, (_, i) => item(`i${i}`))
    const quiet = Array.from({ length: MAX_ROADS }, (_, i) => item(`p${i}`, { project: `a${i}` }))
    const highway = highwayBuilder()([...crowd, ...quiet, item("ask", { flags: ["needsYou"] })], [])
    assert.equal(highway.roads.length, MAX_ROADS)
    assert.ok(at(highway, "ask"))
    assert.equal(highway.hidden, 6)
  })

  test("links only what is drawn", () => {
    const { links } = highwayBuilder()([item("a"), item("b", { dependsOn: ["a", "gone"] })], [{ a: "a", b: "b", kind: "merge", files: [], count: 1 }, { a: "a", b: "gone", kind: "overwrite", files: [], count: 1 }])
    assert.deepEqual(links, [{ a: "a", b: "b", kind: "merge" }, { a: "a", b: "b", kind: "dependsOn" }])
  })

  test("filters", () => {
    const row = item("a", { model: "m1", flags: ["waitingOn"] })
    assert.ok(matches(row, null) && matches(row, { model: "m1" }) && matches(row, { flag: "waitingOn" }) && matches(row, { state: "quiet" }))
    assert.ok(!matches(row, { model: "m2" }) && !matches(row, { stage: "done" }))
  })
})

describe("newControlAlerts", () => {
  const alert = (id: string) => ({ id })

  test("tells only of Mistro Control's alerts that were not there before, and of none when the app opens", () => {
    const alerts = [alert("control:stale:a"), alert("control:late:b"), alert("wa-down")]
    assert.deepEqual(newControlAlerts(alerts, null), [])
    assert.deepEqual(newControlAlerts(alerts, new Set(["control:stale:a"])).map((entry) => entry.id), ["control:late:b"])
  })
})
