import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { SideCar, SideCarActionResult } from "@codenomad/api-types"
import { partitionSelection, selectionAfterAction, splitResults } from "./sidecar-actions"

function sidecar(id: string, status: SideCar["status"], startCommand?: string): SideCar {
  return {
    id,
    kind: "port",
    name: id,
    port: 9000,
    insecure: false,
    prefixMode: "strip",
    status,
    ...(startCommand ? { startCommand } : {}),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }
}

describe("partitionSelection", () => {
  const ordered = [
    sidecar("a", "running"),
    sidecar("b", "stopped"),
    sidecar("c", "running", "node c.js"),
    sidecar("d", "stopped", "node d.js"),
  ]
  const ids = (list: SideCar[]) => list.map((item) => item.id)

  it("lets Start act only on stopped SideCars that have a start command", () => {
    const result = partitionSelection(ordered, new Set(["a", "b", "c", "d"]))
    assert.deepEqual(ids(result.startable), ["d"])
  })

  it("lets Stop act only on running SideCars", () => {
    const result = partitionSelection(ordered, new Set(["a", "b", "d"]))
    assert.deepEqual(ids(result.stoppable), ["a"])
  })

  it("lets Restart act on running ones and on stopped ones that have a start command", () => {
    const result = partitionSelection(ordered, new Set(["a", "b", "c", "d"]))
    assert.deepEqual(ids(result.restartable), ["a", "c", "d"])
  })

  it("skips only SideCars neither action can touch", () => {
    const result = partitionSelection(ordered, new Set(["a", "b", "d"]))
    assert.deepEqual(ids(result.skipped), ["b"])
  })

  it("drops selected ids that no longer exist and keeps list order", () => {
    const result = partitionSelection(ordered, new Set(["c", "deleted", "a"]))
    assert.deepEqual(ids(result.selected), ["a", "c"])
  })
})

describe("selectionAfterAction", () => {
  const ok = (id: string): SideCarActionResult => ({ id, ok: true, status: "stopped" })
  const bad = (id: string): SideCarActionResult => ({ id, ok: false, status: "running", code: "failed" })

  it("clears succeeded ids, keeps failed ones, and leaves unrelated selection alone", () => {
    const outcome = splitResults([ok("a"), bad("b")])
    const next = selectionAfterAction(new Set(["a", "b", "stopped-one"]), ["a", "b"], outcome)
    assert.deepEqual(Array.from(next).sort(), ["b", "stopped-one"])
  })
})
