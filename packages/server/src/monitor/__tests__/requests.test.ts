import { describe, expect, test } from "bun:test"
import Fastify from "fastify"
import type { WorkspaceDescriptor, WorkspaceEventPayload } from "../../api-types"
import { EventBus } from "../../events/bus"
import { PendingAsks } from "../../local-engine/pending-asks"
import { registerChannelMonitorRoutes } from "../../server/routes/channel-monitor"
import { ChannelMonitorService } from "../service"

const PERMISSION = { id: "per_1", sessionID: "s1", permission: "bash", patterns: ["npm test"], always: ["npm *"], metadata: { command: "npm test" } }
const QUESTION = { id: "que_1", sessionID: "s1", questions: [{ question: "Which?", header: "Pick", options: [] }] }

function setup(respond: (route: string, body: unknown) => Response | undefined = () => undefined) {
  const calls: Array<[string, unknown]> = []
  const fetchImpl = (async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const route = `${init.method} ${url.pathname}${decodeURIComponent(url.search)}`
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push([route, body])
    const given = respond(route, body)
    if (given) return given
    if (route === "GET /session/s1") return Response.json({ id: "s1", directory: "/wt" })
    if (route === "GET /permission?directory=/wt") return Response.json([PERMISSION])
    if (route === "GET /question?directory=/wt") return Response.json([QUESTION])
    if (route === "GET /api/session/s1/permission") return Response.json({ data: [PERMISSION] })
    return init.method === "POST" ? Response.json(true) : new Response("", { status: 404 })
  }) as unknown as typeof fetch

  const local = new PendingAsks()
  const localAnswers: unknown[] = []
  const bus = new EventBus()
  const workspace = { id: "ws1", name: "app", path: "/app", status: "ready" } as WorkspaceDescriptor
  const service = new ChannelMonitorService({
    eventBus: bus,
    nomadworks: false,
    opencode: { listWorkspaces: () => [workspace], getPort: () => 4101, getAuthorization: () => undefined, fetchImpl },
    localAsks: {
      list: () => local.list(),
      read: (key, id) => local.read(key, id),
      answer: (key, id, answer) => {
        localAnswers.push([key, id, answer])
        local.close(key, id)
        return key === "live"
      },
      onChange: (listener) => local.onChange(listener),
    },
  })
  service.refresh = async () => service.getSnapshot()
  service.start()
  const app = Fastify()
  registerChannelMonitorRoutes(app, { channelMonitor: service })
  const ask = (type: string, properties: object) =>
    bus.publish({ type: "instance.event", instanceId: "ws1", event: { type, properties } } as WorkspaceEventPayload)
  const read = (id: string) => app.inject(`/api/monitor/requests?id=${encodeURIComponent(id)}`)
  const answer = (id: string, body: object) => app.inject({ method: "POST", url: "/api/monitor/requests/answer", payload: { id, ...body } })
  const posts = () => calls.filter(([route]) => route.startsWith("POST"))
  return { ask, read, answer, posts, local, localAnswers, inbox: () => service.getSnapshot().inbox.map((item) => item.id), service }
}

const PER = "inbox:opencode:ws1:per_1"
const QUE = "inbox:opencode:ws1:que_1"

describe("inbox requests", () => {
  test("an OpenCode permission is read and answered in its session's own folder, once", async () => {
    const m = setup()
    m.ask("permission.asked", PERMISSION)
    expect((await m.read(PER)).json()).toEqual({ id: PER, kind: "permission", request: PERMISSION })
    expect(JSON.stringify(m.service.getSnapshot())).not.toContain("npm test")

    expect((await m.answer(PER, { reply: "reject", message: "use yarn" })).statusCode).toBe(200)
    expect(m.posts()).toEqual([["POST /permission/per_1/reply?directory=/wt", { reply: "reject", message: "use yarn" }]])
    expect(m.inbox()).toEqual([])

    expect((await m.answer(PER, { reply: "once" })).statusCode).toBe(409)
    expect((await m.read(PER)).statusCode).toBe(404)
    expect(m.posts()).toHaveLength(1)
  })

  test("a question takes answers or a dismissal", async () => {
    const m = setup()
    m.ask("question.asked", QUESTION)
    await m.answer(QUE, { answers: [["A"]] })
    m.ask("question.asked", QUESTION)
    await m.answer(QUE, { dismissed: true })
    expect(m.posts()).toEqual([
      ["POST /question/que_1/reply?directory=/wt", { answers: [["A"]] }],
      ["POST /question/que_1/reject?directory=/wt", undefined],
    ])
  })

  test("a request of the v2 API is read and answered through that API", async () => {
    const m = setup()
    m.ask("permission.v2.asked", PERMISSION)
    expect((await m.read(PER)).statusCode).toBe(200)
    await m.answer(PER, { reply: "always" })
    expect(m.posts()).toEqual([["POST /api/session/s1/permission/per_1/reply", { reply: "always" }]])
  })

  test("a failed answer keeps the request; one already settled elsewhere drops it", async () => {
    let status = 500
    const m = setup((route) => (route.startsWith("POST") ? new Response("", { status }) : undefined))
    m.ask("permission.asked", PERMISSION)
    expect((await m.answer(PER, { reply: "once" })).statusCode).toBe(502)
    expect(m.inbox()).toEqual([PER])
    status = 404
    expect((await m.answer(PER, { reply: "once" })).statusCode).toBe(409)
    expect(m.inbox()).toEqual([])
  })

  test("nothing is sent for an answer of the wrong kind, a malformed one, or an unknown request", async () => {
    const m = setup()
    m.ask("permission.asked", PERMISSION)
    expect((await m.answer(PER, { dismissed: true })).statusCode).toBe(400)
    expect((await m.answer(PER, { reply: "yes" })).statusCode).toBe(400)
    expect((await m.answer(PER, { reply: "once", dismissed: true })).statusCode).toBe(400)
    expect((await m.answer("inbox:opencode:ws1:other", { reply: "once" })).statusCode).toBe(409)
    expect(m.posts()).toEqual([])
    expect(m.inbox()).toEqual([PER])
  })

  test("local engine requests go to the waiting run", async () => {
    const m = setup()
    m.local.track("live", { type: "permission", id: "p1", permission: "bash", patterns: ["ls"], always: [] } as never)
    m.local.track("over", { type: "question", id: "q1", questions: [] } as never)
    expect((await m.read("inbox:live:p1")).json().request).toEqual({ id: "p1", sessionID: "live", permission: "bash", patterns: ["ls"], always: [] })
    expect((await m.answer("inbox:live:p1", { reply: "reject", message: "no" })).statusCode).toBe(200)
    expect((await m.answer("inbox:over:q1", { dismissed: true })).statusCode).toBe(409)
    expect(m.localAnswers).toEqual([["live", "p1", { reply: "reject" }], ["over", "q1", { dismissed: true }]])
    expect(m.inbox()).toEqual([])
  })
})
