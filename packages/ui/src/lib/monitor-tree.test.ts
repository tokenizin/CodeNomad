import assert from "node:assert/strict"
import { describe, it as test } from "node:test"

import { nestRows } from "./monitor-tree.ts"

const shape = (rows: Array<{ id: string; parentId?: string }>) => nestRows(rows).map(({ row, depth }) => `${depth}${row.id}`)

describe("monitor rows", () => {
  test("sub-agents follow the session they work for, at any depth", () => {
    assert.deepEqual(
      shape([{ id: "grandchild", parentId: "child" }, { id: "other" }, { id: "child", parentId: "main" }, { id: "main" }]),
      ["0other", "0main", "1child", "2grandchild"],
    )
  })

  test("a row whose parent is not listed is still shown", () => {
    assert.deepEqual(shape([{ id: "child", parentId: "gone" }]), ["0child"])
  })
})
