import assert from "node:assert/strict"
import { describe, it as test } from "node:test"
import type { MonitorSnapshotPayload } from "@codenomad/api-types"

import { ancestorsOf, buildOverview, channelHealth, parseStatus } from "./monitor-overview.ts"

type Row = MonitorSnapshotPayload["conversations"][number]
const row = (id: string, extra: Partial<Row> = {}): Row => ({
  id,
  source: id.split(":")[0] as Row["source"],
  channel: "c",
  peerId: id,
  title: id,
  ...extra,
})
const snap = (conversations: Row[], extra: Partial<MonitorSnapshotPayload> = {}): MonitorSnapshotPayload => ({
  updatedAt: 1,
  channels: [],
  conversations,
  alerts: [],
  inbox: [],
  ...extra,
})
const ask = (conversationId: string, since: string) => ({ id: `i${conversationId}${since}`, conversationId, kind: "question" as const, since })

describe("monitor overview", () => {
  test("statuses become one of four states, with progress apart", () => {
    assert.deepEqual(parseStatus("in_progress 40%"), { state: "working", progress: 40 })
    assert.deepEqual(parseStatus("blocked 250%"), { state: "stuck", progress: 100 })
    assert.deepEqual(parseStatus("needs_review"), { state: "needsYou" })
    assert.deepEqual(["running", "failed", "review", "completed", "queued", null, "??"].map((s) => parseStatus(s).state), [
      "working", "stuck", "needsYou", "quiet", "quiet", "quiet", "quiet",
    ])
  })

  test("a channel is offline only when all its connections are", () => {
    const health = (...all: Array<"up" | "degraded" | "down" | "unknown">) => channelHealth(all.map((health) => ({ health })))
    assert.deepEqual([health("down", "down"), health("up", "down"), health("up", "up"), health("down", "unknown"), health()], [
      "down", "degraded", "up", "down", "unknown",
    ])
  })

  test("a request deep below a session shows on it, and is counted once", () => {
    const overview = buildOverview(
      snap(
        [
          row("opencode:quiet", { preview: "app" }),
          row("opencode:main", { status: "running", preview: "app" }),
          row("opencode:sub", { parentId: "opencode:main", status: "running", preview: "app" }),
          row("opencode:deep", { parentId: "opencode:sub", status: "waiting", preview: "app" }),
        ],
        { inbox: [ask("opencode:deep", "2026-01-02"), ask("opencode:deep", "2026-01-01")] },
      ),
    )
    const channel = overview.channels[0]!
    assert.equal(overview.rows.get("opencode:main")!.state, "needsYou")
    assert.deepEqual(channel.counts, { needsYou: 1, stuck: 0, working: 2, quiet: 1 })
    assert.deepEqual(channel.cells, ["needsYou", "working", "working", "quiet"])
    assert.equal(channel.waitingSince, "2026-01-01")
    assert.deepEqual(channel.groups, [{ name: "app", ids: ["opencode:main", "opencode:quiet"] }])
    assert.deepEqual(ancestorsOf(overview, "opencode:deep").map((up) => up.row.id), ["opencode:main", "opencode:sub"])
  })

  test("a request whose session is not listed yet still counts", () => {
    const overview = buildOverview(snap([], { inbox: [ask("codenomad:new", "2026-01-01")] }))
    assert.equal(overview.channels[0]!.source, "codenomad")
    assert.equal(overview.channels[0]!.counts.needsYou, 1)
    assert.deepEqual(overview.channels[0]!.groups[0]!.ids, ["codenomad:new"])
  })

  test("channels keep their order whatever their state, and an empty one is still drawn", () => {
    const channels = (["opencode", "wa"] as const).map((source) => ({ id: source, source, label: source, health: "down" as const }))
    const overview = buildOverview(snap([row("nomadworks:t", { status: "failed" })], { channels }))
    assert.deepEqual(overview.channels.map((channel) => channel.source), ["wa", "nomadworks", "opencode"])
    assert.deepEqual(buildOverview(null).channels, [])
  })
})
