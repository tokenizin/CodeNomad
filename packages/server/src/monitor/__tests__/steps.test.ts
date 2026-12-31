import { afterEach, describe, expect, spyOn, test } from "bun:test"
import Fastify from "fastify"
import type { WorkspaceDescriptor, WorkspaceEventPayload } from "../../api-types"
import { EventBus } from "../../events/bus"
import { ReplyParts } from "../../local-engine/reply-parts"
import { RunBus } from "../../local-engine/run-bus"
import { registerChannelMonitorRoutes } from "../../server/routes/channel-monitor"
import { Throttle, openCodeActivity } from "../activity"
import { fetchCodeNomadStep, fetchCodeNomadThread } from "../collectors/codenomad-thread"
import { ChannelMonitorService } from "../service"
import { MAX_STEP_TEXT, toStepPayload } from "../steps"

const instanceEvent = (type: string, properties: Record<string, unknown>): WorkspaceEventPayload =>
  ({ type: "instance.event", instanceId: "ws1", event: { type, properties } }) as WorkspaceEventPayload
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("OpenCode steps", () => {
  const parts = [
    { id: "t", type: "text", text: "Looking" },
    { id: "p1", type: "tool", tool: "bash", state: { status: "completed", title: "npm test", input: { command: "npm test", description: "Run tests" }, output: "secret output", time: { start: 1000, end: 3000 } } },
    { id: "p2", type: "tool", tool: "task", state: { status: "running", input: { description: "sub work" }, metadata: { sessionId: "child", output: "so far" }, time: { start: 4000 } } },
  ]
  const setup = () => {
    const workspace = { id: "ws1", name: "app", path: "/app", status: "ready" } as WorkspaceDescriptor
    const session = { id: "s1", title: "Main", directory: "/app", time: { updated: 5 } }
    const routes: Record<string, unknown> = {
      "/session": [session],
      "/session/status": {},
      "/permission": [],
      "/question": [],
      "/session/s1/message": [{ info: { id: "m1", role: "assistant" }, parts }, { info: { id: "m2", role: "assistant" }, parts: [parts[1]] }, { info: { id: "m3", role: "assistant" }, parts: [] }],
      "/session/s1/message/m1": { info: { id: "m1", role: "assistant" }, parts },
    }
    const fetchImpl = (async (input: string) => {
      const found = routes[new URL(input).pathname]
      return found ? Response.json(found) : new Response("", { status: 404 })
    }) as unknown as typeof fetch
    const bus = new EventBus()
    const service = new ChannelMonitorService({
      eventBus: bus,
      nomadworks: false,
      opencode: { listWorkspaces: () => [workspace], getPort: () => 4101, getAuthorization: () => undefined, fetchImpl },
    })
    const app = Fastify()
    registerChannelMonitorRoutes(app, { channelMonitor: service })
    return { bus, service, app }
  }
  const outside = spyOn(globalThis, "fetch")
  afterEach(() => outside.mockClear())
  outside.mockImplementation((async () => new Response("", { status: 503 })) as never)

  test("the thread lists steps in short; one is read in full on its own", async () => {
    const { service, app } = setup()
    await service.refresh()
    const thread = await app.inject("/api/monitor/conversations/thread?id=opencode:ws1:s1")
    expect(thread.json().messages.map((m: { id: string }) => m.id)).toEqual(["m1", "m2"])
    expect(thread.json().messages[0].steps).toEqual([
      { id: "p1", tool: "bash", status: "completed", title: "Run tests", startedAt: "1970-01-01T00:00:01.000Z", endedAt: "1970-01-01T00:00:03.000Z" },
      { id: "p2", tool: "task", status: "running", title: "sub work", startedAt: "1970-01-01T00:00:04.000Z", conversationId: "opencode:ws1:child" },
    ])
    expect(thread.body).not.toContain("secret output")

    const step = (query: string) => app.inject(`/api/monitor/conversations/step?id=opencode:ws1:s1&${query}`)
    expect((await step("message=m1&step=p1")).json()).toMatchObject({ input: '{\n  "command": "npm test",\n  "description": "Run tests"\n}', output: "secret output", truncated: false })
    expect((await step("message=m1&step=p2")).json().output).toBe("so far")
    expect((await step("message=m1&step=t")).statusCode).toBe(404)
    expect((await step("message=nope&step=p1")).statusCode).toBe(404)
    expect((await step("message=m1")).statusCode).toBe(400)
  })

  test("a session shows as running, then not, without a poll", async () => {
    const { bus, service } = setup()
    service.start()
    await service.refresh()
    const seen: string[] = []
    bus.on("monitor.activity", (event) => seen.push(event.conversationId))
    const status = () => service.getSnapshot().conversations[0]?.status
    bus.publish(instanceEvent("session.status", { sessionID: "s1", status: { type: "busy" } }))
    expect(status()).toBe("running")
    bus.publish(instanceEvent("message.part.updated", { sessionID: "s1", part: { type: "tool" } }))
    bus.publish(instanceEvent("session.idle", { sessionID: "s1" }))
    expect(status()).toBeNull()
    expect(seen).toEqual(["opencode:ws1:s1"])
    service.stop()
  })

  test("a start seen while a poll runs is not undone by that poll", async () => {
    const { bus, service } = setup()
    service.start()
    await service.refresh()
    const poll = service.refresh()
    bus.publish(instanceEvent("session.status", { sessionID: "s1", status: { type: "busy" } }))
    await poll
    expect(service.getSnapshot().conversations[0]?.status).toBe("running")
    service.stop()
  })
})

describe("activity", () => {
  test("streamed text and other events are not activity", () => {
    const of = (type: string, properties: object) => openCodeActivity(instanceEvent(type, properties as never))
    expect(of("message.part.delta", { sessionID: "s" })).toBeNull()
    expect(of("message.part.updated", { sessionID: "s", part: { type: "text", time: { start: 1 } } })).toBeNull()
    expect(of("message.part.updated", { sessionID: "s", part: { type: "text", time: { start: 1, end: 2 } } })).toEqual({ conversationId: "opencode:ws1:s" })
    expect(of("session.status", { sessionID: "s", status: { type: "retry" } })).toEqual({ conversationId: "opencode:ws1:s", status: "running" })
    expect(of("session.updated", { sessionID: "s" })).toBeNull()
  })

  test("a burst is announced at once and once more after it, per key", async () => {
    const ran: string[] = []
    const throttle = new Throttle(20, (key) => ran.push(key))
    for (let i = 0; i < 5; i += 1) throttle.call("a")
    throttle.call("b")
    expect(ran).toEqual(["a", "b"])
    await sleep(35)
    expect(ran).toEqual(["a", "b", "a"])
    throttle.stop()
    await sleep(30)
    expect(ran).toEqual(["a", "b", "a"])
  })
})

describe("local engine steps", () => {
  const header = { type: "attach" as const, sessionKey: "s1", startedAt: 1000, user: { id: "u1", text: "Do it", createdAt: 1000 }, assistantId: "a1" }

  test("a run going on shows its steps before anything is saved, in the order they happened", () => {
    const runs = new RunBus()
    const reply = new ReplyParts()
    const changes: string[] = []
    runs.onChange((key, change) => changes.push(`${key} ${change}`))
    runs.onChange(() => {
      throw new Error("a broken watcher")
    })
    runs.start(header, reply)
    const say = (event: Record<string, unknown> & { type: string }) => {
      reply.apply(event)
      runs.publish("s1", event)
    }
    say({ type: "delta", text: "First" })
    say({ type: "tool", id: "c1", name: "bash", input: { command: "ls" } })
    say({ type: "tool_result", id: "c1", name: "bash", output: "files", isError: false })
    say({ type: "delta", text: "Then" })
    say({ type: "tool", id: "c2", name: "read", input: { file_path: "a.ts" } })

    const deps = { store: { readHistory: () => [] }, runs }
    const thread = fetchCodeNomadThread(deps, "s1")
    expect(thread.map((m) => [m.id, m.content, m.steps?.map((s) => `${s.tool} ${s.status} ${s.title}`)])).toEqual([
      ["u1", "Do it", undefined],
      ["a1", "First", ["bash completed ls"]],
      ["a1#1", "Then", ["read running a.ts"]],
    ])
    expect(fetchCodeNomadStep(deps, "s1", "a1", "c1")?.output).toBe("files")
    expect(fetchCodeNomadStep(deps, "s1", "a1#1", "c2")?.step.status).toBe("running")
    expect(fetchCodeNomadStep(deps, "s1", "a1", "c2")).toBeNull()

    const saved = runs.live("s1")
    runs.end("s1")
    expect(fetchCodeNomadThread({ store: { readHistory: () => saved }, runs }, "s1")).toEqual(thread)
    expect(changes).toEqual(["s1 started", "s1 moved", "s1 moved", "s1 moved", "s1 ended"])
  })

  test("a long output keeps its end and says so", () => {
    const payload = toStepPayload({ id: "x", tool: "bash", status: "error", output: `${"a".repeat(MAX_STEP_TEXT)}the reason` })
    expect(payload.output.endsWith("the reason")).toBe(true)
    expect(payload.output).toHaveLength(MAX_STEP_TEXT)
    expect(payload).toMatchObject({ truncated: true, input: "" })
  })
})
