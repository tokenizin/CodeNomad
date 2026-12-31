import { afterEach, describe, expect, spyOn, test } from "bun:test"
import type { WorkspaceDescriptor, WorkspaceEventPayload } from "../../api-types"
import { EventBus } from "../../events/bus"
import { collectOpenCodeMonitor } from "../collectors/opencode"
import { OpenCodeAsks } from "../opencode-asks"
import { ChannelMonitorService } from "../service"
import type { MonitorSnapshot } from "../types"

const event = (type: string, properties: Record<string, unknown>): WorkspaceEventPayload => ({
  type: "instance.event",
  instanceId: "ws1",
  event: { type, properties },
})
const asked = (id = "per_1", sessionID = "s1", type = "permission.asked") => event(type, { id, sessionID, metadata: { command: "rm -rf secret" } })
const workspace = { id: "ws1", name: "app", path: "/app", status: "ready" } as WorkspaceDescriptor

/** An instance that answers as OpenCode does: run state and requests per folder, sessions for all of them. */
function instance(state: {
  sessions: Array<{ id: string; title?: string; parentID?: string; directory?: string; time?: { updated: number } }>
  unlisted?: string[]
  folders: Record<string, { busy?: string[]; permissions?: Array<[string, string]>; questions?: Array<[string, string]> }>
}) {
  const asked: string[] = []
  const fetchImpl = (async (input: string) => {
    const url = new URL(input)
    asked.push(url.pathname + decodeURIComponent(url.search))
    const folder = state.folders[url.searchParams.get("directory") ?? "/app"] ?? {}
    const requests = (rows: Array<[string, string]> = []) => rows.map(([id, sessionID]) => ({ id, sessionID }))
    if (url.pathname === "/session") return Response.json(state.sessions.filter((s) => !state.unlisted?.includes(s.id)))
    if (url.pathname === "/session/status") return Response.json(Object.fromEntries((folder.busy ?? []).map((id) => [id, { type: "busy" }])))
    if (url.pathname === "/permission") return Response.json(requests(folder.permissions))
    if (url.pathname === "/question") return Response.json(requests(folder.questions))
    const session = state.sessions.find((s) => url.pathname === `/session/${s.id}`)
    return session ? Response.json(session) : new Response("", { status: 404 })
  }) as unknown as typeof fetch
  return { asked, deps: { listWorkspaces: () => [workspace], getPort: () => 4101, getAuthorization: () => undefined, fetchImpl } }
}

describe("asks from the event stream", () => {
  test("open on asked, close on the answer, in both API versions", () => {
    for (const v of ["", "v2."]) {
      const asks = new OpenCodeAsks()
      expect(asks.track(asked("per_1", "s1", `permission.${v}asked`), 1)).toBe(true)
      expect(asks.track(asked("que_1", "s2", `question.${v}asked`), 2)).toBe(true)
      expect(asks.list().map((a) => [a.kind, a.sessionId, a.since])).toEqual([["permission", "s1", 1], ["question", "s2", 2]])
      expect(JSON.stringify(asks.list())).not.toContain("secret")
      asks.track(event(`permission.${v}replied`, { sessionID: "s1", requestID: "per_1" }))
      asks.track(event(`question.${v}rejected`, { sessionID: "s2", requestID: "que_1" }))
      expect(asks.list()).toEqual([])
    }
  })

  test("end with the run, the session or the workspace, and ignore everything else", () => {
    const ends: WorkspaceEventPayload[] = [
      event("session.idle", { sessionID: "s1" }),
      event("session.status", { sessionID: "s1", status: { type: "idle" } }),
      event("session.deleted", { info: { id: "s1" } }),
      { type: "workspace.stopped", workspaceId: "ws1" },
    ]
    for (const end of ends) {
      const asks = new OpenCodeAsks()
      asks.track(asked())
      expect(asks.track(event("session.status", { sessionID: "s1", status: { type: "busy" } }))).toBe(false)
      expect(asks.track(event("session.idle", { sessionID: "other" }))).toBe(false)
      expect(asks.list()).toHaveLength(1)
      expect(asks.track(end)).toBe(true)
      expect(asks.list()).toEqual([])
    }
  })
})

describe("asks and sub-agents from a poll", () => {
  test("a missed request is found, and one left behind by a stopped run is not", async () => {
    const asks = new OpenCodeAsks()
    const { deps } = instance({
      sessions: [{ id: "live", directory: "/app" }, { id: "stopped", directory: "/app" }],
      folders: { "/app": { busy: ["live"], permissions: [["per_1", "live"], ["per_2", "stopped"]] } },
    })
    asks.track(asked("per_2", "stopped"))
    await collectOpenCodeMonitor(deps, asks)
    expect(asks.list().map((a) => a.requestId)).toEqual(["per_1"])
  })

  test("a worktree is asked about itself, so its request stays while it runs and goes when it stops", async () => {
    const asks = new OpenCodeAsks()
    asks.track(asked("per_1", "wt"))
    const folders: Parameters<typeof instance>[0]["folders"] = { "/app": {}, "/wt": { busy: ["wt"], permissions: [["per_1", "wt"]] } }
    const { deps, asked: urls } = instance({ sessions: [{ id: "wt", directory: "/wt" }, { id: "old", directory: "/quiet" }], folders })
    const { conversations } = await collectOpenCodeMonitor(deps, asks)
    expect(asks.list()).toHaveLength(1)
    expect(conversations.find((row) => row.peerId === "wt")?.status).toBe("running")
    expect(urls.some((url) => url.includes("/quiet"))).toBe(false)

    folders["/wt"] = { permissions: [["per_1", "wt"]] }
    await collectOpenCodeMonitor(deps, asks)
    expect(asks.list()).toEqual([])
  })

  test("an instance that does not answer drops nothing", async () => {
    const asks = new OpenCodeAsks()
    asks.track(asked())
    const { deps } = instance({ sessions: [], folders: {} })
    await collectOpenCodeMonitor({ ...deps, fetchImpl: (async () => { throw new Error("down") }) as unknown as typeof fetch }, asks)
    expect(asks.list()).toHaveLength(1)
  })

  test("a poll that started before an event does not undo it", () => {
    const asks = new OpenCodeAsks()
    const revision = asks.revision("ws1")
    asks.track(asked())
    asks.reconcile("ws1", { revision, permissions: [], questions: [], busy: new Set(), covered: new Set(["s1"]) })
    expect(asks.list()).toHaveLength(1)
  })

  test("running and waiting sub-agents are listed under their parents, finished ones are not", async () => {
    const asks = new OpenCodeAsks()
    asks.track(asked("per_1", "deep"))
    const { deps } = instance({
      sessions: [
        { id: "main", title: "Main", directory: "/app", time: { updated: 1 } },
        { id: "child", parentID: "main", directory: "/app", time: { updated: 2 } },
        { id: "deep", parentID: "child", directory: "/app", time: { updated: 3 } },
        { id: "done", parentID: "main", directory: "/app", time: { updated: 4 } },
      ],
      unlisted: ["main", "deep"],
      folders: { "/app": { busy: ["main", "child", "deep"], permissions: [["per_1", "deep"]] } },
    })
    const { conversations } = await collectOpenCodeMonitor(deps, asks)
    expect(conversations.map((row) => [row.peerId, row.parentId])).toEqual([
      ["deep", "opencode:ws1:child"],
      ["child", "opencode:ws1:main"],
      ["main", undefined],
    ])
  })
})

describe("monitor service", () => {
  let fetchSpy: { mockRestore: () => void } | null = null
  afterEach(() => fetchSpy?.mockRestore())

  test("a request reaches open pages at once and leaves when it is answered", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => Promise.reject(new Error("offline"))) as never)
    const bus = new EventBus()
    const seen: MonitorSnapshot[] = []
    bus.on("monitor.updated", (e: { snapshot: MonitorSnapshot }) => seen.push(e.snapshot))
    const { deps } = instance({ sessions: [{ id: "s1", title: "Fix it", directory: "/app" }], folders: { "/app": { busy: ["s1"] } } })
    const service = new ChannelMonitorService({ eventBus: bus, nomadworks: false, opencode: deps })
    service.start()
    await service.refresh()

    bus.publish(asked())
    expect(seen.at(-1)?.inbox).toMatchObject([{ conversationId: "opencode:ws1:s1", kind: "permission" }])
    expect(seen.at(-1)?.conversations[0]).toMatchObject({ title: "Fix it", status: "waiting" })

    bus.publish(event("permission.replied", { sessionID: "s1", requestID: "per_1" }))
    expect(seen.at(-1)?.inbox).toEqual([])
    expect(seen.at(-1)?.conversations[0]?.status).toBe("running")

    service.stop()
    const count = seen.length
    bus.publish(asked())
    expect(seen).toHaveLength(count)
  })
})
