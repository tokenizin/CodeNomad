import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { WorkItem, WorkOverlap, WorkSource } from "@codenomad/api-types"
import { Bow } from "./bow.ts"
import { HALL, MAX_PLAYERS, partOf, scoreBuilder, type Player } from "./score.ts"

const work = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  id, tool: "opencode", title: id, project: "app", stage: "building", running: false, flags: [], dependsOn: [], waitingFor: [], openFiles: 0, ...over,
})
const far = (a: Player, b: Player) => {
  const at = ({ seat }: Player) => [Math.sin(seat.angle) * seat.radius, Math.cos(seat.angle) * seat.radius] as const
  const [[ax, ay], [bx, by]] = [at(a), at(b)]
  return Math.hypot(ax - bx, ay - by)
}

describe("the orchestra's seats", () => {
  it("gives every kind of trouble its own gesture", () => {
    assert.equal(partOf(work("a", { running: true })), "plays")
    assert.equal(partOf(work("a", { running: true, flags: ["needsYou", "overlap"] })), "asks")
    assert.equal(partOf(work("a", { flags: ["blocked", "drift"] })), "broken")
    assert.equal(partOf(work("a", { running: true, flags: ["overlap"] })), "tangled")
    assert.equal(partOf(work("a", { running: true, flags: ["drift"] })), "astray")
    assert.equal(partOf(work("a", { flags: ["waitingOn"] })), "waits")
    assert.equal(partOf(work("a", { flags: ["stale"] })), "rests")
  })

  it("seats nobody on another's lap, and leaves out only the quietest", () => {
    const items = Array.from({ length: 70 }, (_, i) => work(`w${i}`, { project: `p${i % 12}`, running: i % 2 === 0, flags: i === 69 ? ["needsYou"] : [] }))
    const score = scoreBuilder()(items, [], [], "project")
    assert.equal(score.players.length, MAX_PLAYERS)
    assert.equal(score.hidden, 70 - MAX_PLAYERS)
    assert.equal(score.notes.length, 70)
    assert.ok(score.players.some((player) => player.id === "w69"))
    assert.equal(score.players.filter((player) => player.part === "plays").length, 35)
    assert.deepEqual(score.sections.map((section) => section.kind), [...Array(7).fill("named"), "more"])
    for (const a of score.players) {
      assert.ok(Math.abs(a.seat.angle) <= HALL.half)
      for (const b of score.players) if (a !== b) assert.ok(far(a, b) > 0.55, `${a.id} and ${b.id}: ${far(a, b)}`)
    }
  })

  it("keeps a player's seat when others leave, and its note moves up with the work", () => {
    const build = scoreBuilder()
    const items = ["a", "b", "c"].map((id) => work(id))
    const seat = (score: ReturnType<typeof build>, id: string) => score.players.find((player) => player.id === id)!.seat
    const before = build(items, [], [], "project")
    const after = build([work("b"), work("c", { stage: "review" })], [], [], "project")
    assert.deepEqual(seat(after, "c"), seat(before, "c"))
    assert.deepEqual(after.notes.map(({ id, line }) => [id, line]), [["b", 2], ["c", 3]])
  })

  it("done work is a note without a player, unless someone is at it", () => {
    const score = scoreBuilder()([work("a", { stage: "done" }), work("b", { stage: "done", running: true }), work("c", { stage: "done", flags: ["unmerged"] })], [], [], "project")
    assert.deepEqual(score.players.map((player) => player.id), ["b"])
    assert.deepEqual(score.notes.map((note) => note.state), ["quiet", "working", "risk"])
  })

  it("ties those who share files and those who wait, and sets a chair for each tool it cannot see", () => {
    const overlap: WorkOverlap = { a: "a", b: "b", kind: "merge", files: [], count: 1 }
    const sources: WorkSource[] = [{ tool: "hermes", state: "unsupported", items: 0 }, { tool: "cursor", state: "not_found", items: 0 }]
    const { players, absent, sections } = scoreBuilder()(
      [work("a", { flags: ["overlap"], model: "m" }), work("b", { flags: ["overlap"] }), work("c", { stage: "planned", flags: ["waitingOn"], dependsOn: ["gone", "a"] })],
      [overlap], sources, "model",
    )
    const get = (id: string) => players.find((player) => player.id === id)!
    assert.equal(get("a").tangledWith, "b")
    assert.equal(get("b").tangledWith, "a")
    assert.equal(get("c").waitsFor, "a")
    assert.deepEqual(absent.map((chair) => chair.tool), ["hermes"])
    assert.deepEqual(sections.map(({ kind, name }) => [kind, name]), [["named", "m"], ["none", ""]])
  })
})

describe("a bow", () => {
  it("moves once for each real call, and never without one", () => {
    const bow = new Bow()
    assert.deepEqual(bow.at(5), { place: 0, sound: 0 })
    bow.hear([10, 10.1, 14])
    bow.hear([10, 10.1, 14, 15])
    assert.equal(bow.begun(0, 20), 3)
    assert.equal(bow.at(9).sound, 0)
    assert.deepEqual([bow.at(10).place, bow.at(12).place, bow.at(13.9).place, bow.at(15).place], [-1, 1, 1, -1])
    assert.equal(bow.at(11).sound, 1)
    assert.ok(bow.at(13.9).sound < 0.03)
    assert.ok(bow.at(40).sound < 1e-9)
    assert.equal(bow.next(10), 14)
  })

  it("never jumps, however close the calls", () => {
    const bow = new Bow()
    bow.hear([1, 1.4, 1.75, 4, 5.2, 5.6])
    for (let t = 0; t < 9; t += 0.01) {
      const [a, b] = [bow.at(t), bow.at(t + 0.01)]
      assert.ok(Math.abs(a.place - b.place) < 0.12 && Math.abs(a.sound - b.sound) < 0.12, `at ${t}`)
    }
  })
})
