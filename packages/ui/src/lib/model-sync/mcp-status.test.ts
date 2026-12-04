import { test } from "node:test"
import assert from "node:assert/strict"

import { parseMcpStatus, connectedMcpServers, failedMcpServers } from "./mcp-status"

test("parseMcpStatus returns [] for undefined / null / non-object", () => {
  assert.deepEqual(parseMcpStatus(undefined), [])
  assert.deepEqual(parseMcpStatus(null), [])
  assert.deepEqual(parseMcpStatus({} as never), [])
})

test("parseMcpStatus maps connected -> running, failed -> error, other -> stopped", () => {
  const raw = {
    "server-a": { status: "connected" },
    "server-b": { status: "failed", error: "boom" },
    "server-c": { status: "idle" },
  }
  const parsed = parseMcpStatus(raw)
  assert.equal(parsed.length, 3)
  const a = parsed.find((s) => s.name === "server-a")
  const b = parsed.find((s) => s.name === "server-b")
  const c = parsed.find((s) => s.name === "server-c")
  assert.equal(a?.status, "running")
  assert.equal(b?.status, "error")
  assert.equal(b?.error, "boom")
  assert.equal(c?.status, "stopped")
  assert.equal(c?.error, undefined)
})

test("parseMcpStatus drops entries without a status string", () => {
  const raw = {
    "server-a": { status: "connected" },
    "server-b": {},
    "server-c": { error: "no status field" },
  }
  const parsed = parseMcpStatus(raw as never)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].name, "server-a")
})

test("parseMcpStatus drops non-object values silently", () => {
  const raw = {
    "server-a": { status: "connected" },
    "server-b": null,
    "server-c": "connected",
  }
  const parsed = parseMcpStatus(raw as never)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].name, "server-a")
})

test("parseMcpStatus ignores non-string error fields", () => {
  const raw = { "server-a": { status: "failed", error: { code: 42 } } }
  const parsed = parseMcpStatus(raw as never)
  assert.equal(parsed[0].status, "error")
  assert.equal(parsed[0].error, undefined)
})

test("connectedMcpServers / failedMcpServers filter by status", () => {
  const parsed = parseMcpStatus({
    "a": { status: "connected" },
    "b": { status: "failed", error: "x" },
    "c": { status: "connected" },
    "d": { status: "idle" },
  })
  assert.deepEqual(
    connectedMcpServers(parsed).map((s) => s.name),
    ["a", "c"],
  )
  assert.deepEqual(
    failedMcpServers(parsed).map((s) => s.name),
    ["b"],
  )
})
