import { describe, expect, test } from "bun:test"
import { inboxFrom } from "../collectors/inbox"
import { ChannelMonitorService } from "../service"
import type { PendingAsk } from "../../local-engine/pending-asks"

const ask = (over: Partial<PendingAsk> = {}): PendingAsk => ({ sessionKey: "s1", requestId: "per_1", kind: "permission", since: 1_700_000_000_000, ...over })

describe("agent inbox", () => {
  test("each waiting ask becomes one row that names its conversation and kind, and nothing else", () => {
    const [row] = inboxFrom([ask({ kind: "question" })])
    expect(row).toEqual({
      id: "inbox:s1:per_1",
      conversationId: "codenomad:s1",
      kind: "question",
      since: "2023-11-14T22:13:20.000Z",
    })
    expect(Object.keys(row).sort()).toEqual(["conversationId", "id", "kind", "since"])
  })

  test("no asks, no rows", () => {
    expect(inboxFrom([])).toEqual([])
  })

  test("the monitor snapshot carries the inbox it was given", async () => {
    const published: unknown[] = []
    const service = new ChannelMonitorService({
      eventBus: { publish: (event: unknown) => published.push(event) } as never,
      nomadworks: false,
      localAsks: { list: () => [ask()], read: () => undefined, answer: () => false, onChange: () => () => {} },
    })
    const snapshot = await service.refresh()
    expect(snapshot.inbox.map((row) => row.kind)).toEqual(["permission"])
    expect(service.getSnapshot().inbox).toHaveLength(1)
  })

  test("without a source the inbox stays empty", async () => {
    const service = new ChannelMonitorService({ eventBus: { publish: () => {} } as never, nomadworks: false })
    expect((await service.refresh()).inbox).toEqual([])
  })
})
