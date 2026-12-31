import { describe, expect, test } from "bun:test"
import { PendingAsks } from "../pending-asks"

describe("PendingAsks", () => {
  test("a permission or question opens an ask; a reply closes only that ask", () => {
    const asks = new PendingAsks()
    asks.track("s1", { type: "permission", id: "per_1" }, 10)
    asks.track("s1", { type: "question", id: "q_1" }, 20)
    expect(asks.list()).toEqual([
      { sessionKey: "s1", requestId: "per_1", kind: "permission", since: 10 },
      { sessionKey: "s1", requestId: "q_1", kind: "question", since: 20 },
    ])
    asks.close("s1", "per_1")
    expect(asks.list().map((a) => a.requestId)).toEqual(["q_1"])
  })

  test("the end of a run clears its asks and leaves other sessions alone", () => {
    const asks = new PendingAsks()
    asks.track("s1", { type: "question", id: "q_1" })
    asks.track("s2", { type: "permission", id: "per_2" })
    asks.track("s1", { type: "final" })
    expect(asks.list().map((a) => a.sessionKey)).toEqual(["s2"])
    asks.track("s2", { type: "error" })
    expect(asks.list()).toEqual([])
  })

  test("other events, and events without an id, change nothing", () => {
    const asks = new PendingAsks()
    asks.track("s1", { type: "delta" })
    asks.track("s1", { type: "permission" })
    asks.track("s1", { type: "question", id: "" })
    asks.track("s1", { type: "question", id: 7 })
    expect(asks.list()).toEqual([])
  })

  test("the same request is recorded once", () => {
    const asks = new PendingAsks()
    asks.track("s1", { type: "permission", id: "p" }, 1)
    asks.track("s1", { type: "permission", id: "p" }, 5)
    expect(asks.list()).toEqual([{ sessionKey: "s1", requestId: "p", kind: "permission", since: 5 }])
  })

  test("closing an unknown ask or session is harmless", () => {
    const asks = new PendingAsks()
    asks.close("nope", "x")
    asks.closeSession("nope")
    expect(asks.list()).toEqual([])
  })
})

describe("PendingAsks contents", () => {
  test("what is asked is readable on its own, not in the list, and goes with the ask", () => {
    const asks = new PendingAsks()
    let changes = 0
    const stop = asks.onChange(() => (changes += 1))
    const event = { type: "permission", id: "p", patterns: ["secret"] }
    asks.track("s1", event)
    expect(JSON.stringify(asks.list())).not.toContain("secret")
    expect(asks.read("s1", "p")).toEqual(event)
    asks.track("s1", { type: "final" })
    expect(asks.read("s1", "p")).toBeUndefined()
    expect(changes).toBe(2)
    stop()
    asks.track("s1", event)
    expect(changes).toBe(2)
  })
})
