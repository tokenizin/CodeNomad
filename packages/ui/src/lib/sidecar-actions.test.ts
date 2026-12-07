import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { SideCar, SideCarActionResult } from "@codenomad/api-types"
import { partitionSelection, selectionAfterAction, splitResults } from "./sidecar-actions"

function sidecar(id: string, status: SideCar["status"]): SideCar {
  return {
    id,
    kind: "port",
    name: id,
    port: 9000,
    insecure: false,
    prefixMode: "strip",
    status,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }
}

describe("partitionSelection", () => {
  const ordered = [sidecar("a", "running"), sidecar("b", "stopped"), sidecar("c", "running")]

  it("only treats running SideCars as actionable and reports the rest as skipped", () => {
    const result = partitionSelection(ordered, new Set(["a", "b"]))
    assert.deepEqual(result.selected.map((item) => item.id), ["a", "b"])
    assert.deepEqual(result.actionable.map((item) => item.id), ["a"])
    assert.deepEqual(result.skipped.map((item) => item.id), ["b"])
  })

  it("drops selected ids that no longer exist", () => {
    const result = partitionSelection(ordered, new Set(["c", "deleted"]))
    assert.deepEqual(result.selected.map((item) => item.id), ["c"])
  })

  it("keeps list order regardless of selection order", () => {
    const result = partitionSelection(ordered, new Set(["c", "a"]))
    assert.deepEqual(result.actionable.map((item) => item.id), ["a", "c"])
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
