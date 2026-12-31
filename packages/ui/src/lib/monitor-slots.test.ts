import assert from "node:assert/strict"
import { describe, it as test } from "node:test"
import { buildOverview } from "./monitor-overview.ts"
import { PLATE_COLUMNS, PLATE_ROWS, assignSlots, visibleSessions } from "./monitor-slots.ts"

describe("places in the 3D view", () => {
  test("do not depend on the order sessions are listed in", () => {
    assert.deepEqual([...assignSlots(new Map(), ["s10", "s2", "s1"])].sort(), [...assignSlots(new Map(), ["s1", "s2", "s10"])].sort())
    assert.equal(assignSlots(new Map(), ["s10", "s2"]).get("s2"), 0)
  })

  test("stay when others come and go, and freed ones are used again", () => {
    const first = assignSlots(new Map(), ["a", "b", "c"])
    const second = assignSlots(first, ["c", "0new", "a", "z"])
    assert.deepEqual(Object.fromEntries(second), { a: 0, c: 2, "0new": 1, z: 3 })
  })

  test("a full plate keeps every session that needs someone", () => {
    const total = PLATE_COLUMNS * PLATE_ROWS + 15
    const conversations = Array.from({ length: total }, (_, i) => ({
      id: `wa:${i}`, source: "wa" as const, channel: "whatsapp", peerId: `${i}`, title: `${i}`, status: i >= total - 5 ? "needs_review" : "open",
    }))
    const overview = buildOverview({ updatedAt: 1, channels: [], conversations, alerts: [], inbox: [] })
    const drawn = visibleSessions(overview, "wa")
    assert.equal(drawn.length, PLATE_COLUMNS * PLATE_ROWS)
    assert.equal(drawn.filter((id) => overview.rows.get(id)!.state === "needsYou").length, 5)
  })
})
