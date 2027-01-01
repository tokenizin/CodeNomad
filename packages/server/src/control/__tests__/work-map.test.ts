import { describe, expect, it } from "bun:test"
import type { GitFacts } from "../git-work"
import { editedByTool } from "../edited-files"
import { buildModels } from "../models"
import { buildWorkMap, MAX_ITEMS, parseDependsOn, SLOW_MS, STALE_MS, type TaskInput, type ToolSession } from "../work-map"

const now = 1_800_000_000_000
const HOUR = 3_600_000
const facts = (root: string, branch: string, dirty: string[] = [], ahead: string[] = [], key = "repo"): GitFacts => ({
  key, project: "app", root, branch, dirty: new Set(dirty), ahead: new Set(ahead),
})
const session = (id: string, over: Partial<ToolSession> = {}): ToolSession => ({
  id, tool: "opencode", title: id, folder: "/r", running: false, edited: [], updatedAt: now - HOUR, ...over,
})
function map(sessions: Array<[ToolSession, GitFacts?]>, tasks: TaskInput[] = [], git: GitFacts[] = []) {
  const gitOf = new Map(sessions.flatMap(([row, fact]) => (fact ? [[row.id, fact] as const] : [])))
  const built = buildWorkMap({ now, sessions: sessions.map(([row]) => row), tasks, tasksProject: "app", git: [...new Set([...git, ...gitOf.values()])], gitOf })
  return { ...built, get: (id: string) => built.items.find((item) => item.id === id) }
}
const T = (n: string) => `TASK-2026-12-05-${n}`

describe("dependencies", () => {
  it("reads the ways task files write them", () => {
    expect(parseDependsOn(`${T("003")} (22eebbcab), 004 (90873a3bf), 006 (T7 007 evidence)`)).toEqual([T("003"), T("004"), T("006")])
    expect(parseDependsOn([T("014"), T("014")])).toEqual([T("014")])
    for (const none of ["none", undefined, null, 4, "004"]) expect(parseDependsOn(none)).toEqual([])
  })

  it("tells waiting from started too early, and lets go once the dependency is done", () => {
    const at = (first: string, second: string) =>
      map([], [
        { taskId: `${T("001")}-base`, title: "Base", status: first, updatedAt: now },
        { taskId: `${T("002")}-next`, status: second, dependsOn: T("001"), updatedAt: now },
      ]).get(`nomadworks:${T("002")}-next`)!
    expect(at("in_progress", "queued")).toMatchObject({ flags: ["waitingOn"], waitingFor: ["Base"], stage: "planned", dependsOn: [`nomadworks:${T("001")}-base`] })
    expect(at("in_progress", "review").flags).toEqual(["outOfOrder"])
    expect(at("queued", "completed").flags).toEqual(["outOfOrder"])
    expect(at("completed", "queued")).toMatchObject({ flags: [], waitingFor: [] })
  })
})

describe("stage", () => {
  it("follows the files, not the talk", () => {
    const git = facts("/r", "main", ["open.ts"], ["committed.ts"])
    const { get } = map([
      [session("talk"), git],
      [session("open", { edited: ["/r/open.ts"] }), git],
      [session("committed", { edited: ["committed.ts"] }), git],
      [session("merged", { edited: ["/r/old.ts"] }), git],
      [session("again", { edited: ["/r/old.ts"], running: true, updatedAt: now }), git],
    ])
    expect(["talk", "open", "committed", "merged", "again"].map((id) => get(id)?.stage)).toEqual(["idea", "building", "review", "done", "building"])
  })

  it("a task is running while a session that names it runs", () => {
    const { get } = map([[session("s", { running: true, model: "m1", taskHint: `tasks/todo/${T("001")}-x.md`, updatedAt: now })]], [{ taskId: `${T("001")}-x`, status: "in_progress", createdAt: now - 90 * HOUR }])
    expect(get(`nomadworks:${T("001")}-x`)).toMatchObject({ running: true, model: "m1", flags: [] })
    expect(get("s")?.taskId).toBe(`nomadworks:${T("001")}-x`)
  })
})

describe("health", () => {
  it("marks silence by whether something should be going on", () => {
    const git = facts("/r", "b", ["a.ts"])
    const { get } = map([
      [session("quiet run", { running: true, updatedAt: now - SLOW_MS - 1 })],
      [session("asks", { running: true, needsYou: true, updatedAt: now - 5 * STALE_MS })],
      [session("left", { edited: ["a.ts"], updatedAt: now - STALE_MS - 1 }), git],
    ])
    expect(get("quiet run")?.flags).toEqual(["slow"])
    expect(get("asks")?.flags).toEqual(["needsYou"])
    expect(get("left")?.flags).toEqual(["stale"])
  })
})

describe("overlaps", () => {
  it("one folder is an overwrite, two branches a merge, other repositories nothing", () => {
    const main = facts("/r", "main", ["x.ts", "y.ts"])
    const branch = facts("/wt", "feature", [], ["x.ts"])
    const other = facts("/o", "main", ["x.ts"], [], "other")
    const built = map([
      [session("a", { edited: ["/r/x.ts", "/r/y.ts"] }), main],
      [session("b", { edited: ["/r/y.ts"] }), main],
      [session("c", { folder: "/wt", edited: ["x.ts"] }), branch],
      [session("d", { folder: "/o", edited: ["x.ts"] }), other],
    ])
    expect(built.overlaps).toEqual([
      { a: "a", b: "b", kind: "overwrite", files: ["y.ts"], count: 1 },
      { a: "a", b: "c", kind: "merge", files: ["x.ts"], count: 1 },
    ])
    expect(built.get("d")?.flags).toEqual([])
  })

  it("sees work no session claims, and names each file's changes once", () => {
    const main = facts("/r", "main", ["x.ts", "mine.ts"])
    const branch = facts("/wt", "by-hand", ["x.ts"])
    const built = map([[session("a", { edited: ["/r/x.ts"] }), main]], [], [branch])
    expect(built.get("git:/r")).toMatchObject({ openFiles: 1, flags: [] })
    expect(built.get("git:/wt")).toMatchObject({ title: "by-hand", stage: "building", flags: ["overlap"] })
    expect(built.overlaps).toHaveLength(1)
  })

  it("credits shell changes to a session only when it is alone", () => {
    const main = facts("/r", "main", ["x.ts", "sh.ts"])
    const one: [ToolSession, GitFacts] = [session("a", { running: true, updatedAt: now }), main]
    const other: [ToolSession, GitFacts] = [session("b", { edited: ["x.ts"] }), main]
    expect(map([one, other]).get("a")).toMatchObject({ openFiles: 1, stage: "building", flags: [] })
    const two = map([one, [{ ...other[0], running: true, updatedAt: now }, main]])
    expect(two.get("a")).toMatchObject({ openFiles: 0, stage: "idea" })
    expect(two.get("git:/r")?.openFiles).toBe(1)
  })

  it("old sessions in one folder do not count as a clash", () => {
    const main = facts("/r", "main", ["x.ts"])
    expect(map([[session("a", { edited: ["x.ts"] }), main], [session("b", { edited: ["x.ts"], updatedAt: now - 30 * HOUR }), main]]).overlaps).toEqual([])
  })
})

it("drops the quiet first when there is too much, and says how many", () => {
  const sessions = Array.from({ length: MAX_ITEMS + 5 }, (_, i): [ToolSession] => [session(`s${i}`)])
  const built = map([...sessions, [session("asks", { needsYou: true, running: true })]])
  expect(built.items).toHaveLength(MAX_ITEMS)
  expect(built.items[0]!.id).toBe("asks")
  expect(built.hidden).toBe(6)
})

it("reads edited files from the tools of both engines", () => {
  expect(editedByTool("edit", { filePath: "/a" })).toEqual(["/a"])
  expect(editedByTool("Write", { file_path: "/b" })).toEqual(["/b"])
  expect(editedByTool("apply_patch", { patchText: "*** Begin Patch\n*** Update File: a.ts\n*** Move to: b.ts\n@@\n*** Add File: c.ts\n+x" })).toEqual(["a.ts", "b.ts", "c.ts"])
  expect(editedByTool("read", { filePath: "/a" })).toEqual([])
})

it("counts a model's sessions once, with its queue and memory", () => {
  const { items } = map([[session("a", { model: "m1", running: true, updatedAt: now, title: T("001") })], [session("b", { model: "m1" })]], [{ taskId: T("001"), status: "in_progress", updatedAt: now }])
  expect(buildModels(items, [{ key: "p/m1", queued: 2, rateLimited: 3 }, { key: "p/unused", queued: 0, rateLimited: 0 }], [{ name: "llama", bytes: 9 }])).toEqual([
    { model: "m1", running: 1, total: 2, queued: 2, rateLimited: 3 },
    { model: "llama", running: 0, total: 0, loadedBytes: 9 },
  ])
})

it("a task moves as those who work on it do; who does not tell its times has none", () => {
  const { get } = map(
    [[session("a", { title: T("001"), strokes: [now - 70_000, now - 9000, now - 9000] })], [session("b", { title: T("001"), strokes: [now - 20_000] })], [session("c", { title: T("002") })]],
    [{ taskId: T("001"), status: "in_progress", updatedAt: now }, { taskId: T("002"), status: "in_progress", updatedAt: now }],
  )
  expect(get("a")!.strokes).toEqual([now - 9000])
  expect(get(`nomadworks:${T("001")}`)!.strokes).toEqual([now - 20_000, now - 9000])
  expect(get("c")).not.toHaveProperty("strokes")
  expect(get(`nomadworks:${T("002")}`)).not.toHaveProperty("strokes")
})
