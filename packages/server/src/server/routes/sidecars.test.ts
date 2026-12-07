import assert from "node:assert/strict"
import { describe, it } from "node:test"
import Fastify from "fastify"

import type { SideCarAction, SideCarActionResult } from "../../api-types"
import type { SideCarManager } from "../../sidecars/manager"
import { registerSideCarRoutes } from "./sidecars"

function createApp(control: (action: SideCarAction, ids: string[]) => Promise<SideCarActionResult[]>) {
  const app = Fastify()
  registerSideCarRoutes(app, { sidecarManager: { control } as unknown as SideCarManager })
  return app
}

describe("POST /api/sidecars/actions", () => {
  it("passes the action and ids to the manager and returns per-SideCar results", async () => {
    const calls: Array<[SideCarAction, string[]]> = []
    const app = createApp(async (action, ids) => {
      calls.push([action, ids])
      return ids.map((id) => ({ id, ok: true, status: "stopped" as const }))
    })

    const response = await app.inject({ method: "POST", url: "/api/sidecars/actions", payload: { action: "stop", ids: ["a", "b"] } })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(calls, [["stop", ["a", "b"]]])
    assert.deepEqual(response.json(), {
      results: [
        { id: "a", ok: true, status: "stopped" },
        { id: "b", ok: true, status: "stopped" },
      ],
    })
    await app.close()
  })

  it("rejects unknown actions, empty id lists, and malformed bodies without touching the manager", async () => {
    let called = false
    const app = createApp(async () => {
      called = true
      return []
    })

    for (const payload of [{ action: "kill", ids: ["a"] }, { action: "START", ids: ["a"] }, { action: "stop", ids: [] }, { action: "stop" }, {}]) {
      const response = await app.inject({ method: "POST", url: "/api/sidecars/actions", payload })
      assert.equal(response.statusCode, 400, JSON.stringify(payload))
    }
    assert.equal(called, false)
    await app.close()
  })
})

describe("start command validation", () => {
  function createCrudApp() {
    const seen: Array<[string, unknown]> = []
    const app = Fastify()
    registerSideCarRoutes(app, {
      sidecarManager: {
        create: async (input: unknown) => (seen.push(["create", input]), { id: "x" }),
        update: async (id: string, input: unknown) => (seen.push([`update:${id}`, input]), { id }),
      } as unknown as SideCarManager,
    })
    return { app, seen }
  }

  it("accepts a start command on create and passes it through trimmed", async () => {
    const { app, seen } = createCrudApp()
    const response = await app.inject({
      method: "POST",
      url: "/api/sidecars",
      payload: { name: "Svc", port: 9000, startCommand: "  node svc.js  ", startCwd: "  ~/svc  " },
    })
    assert.equal(response.statusCode, 201)
    const created = seen[0]![1] as { startCommand: string; startCwd: string }
    assert.equal(created.startCommand, "node svc.js")
    assert.equal(created.startCwd, "~/svc")
    await app.close()
  })

  it("lets an update clear the command with an empty string, but rejects oversized ones", async () => {
    const { app, seen } = createCrudApp()
    const cleared = await app.inject({ method: "PUT", url: "/api/sidecars/svc", payload: { startCommand: "" } })
    assert.equal(cleared.statusCode, 200)
    assert.deepEqual(seen[0], ["update:svc", { startCommand: "" }])

    const tooLong = await app.inject({ method: "PUT", url: "/api/sidecars/svc", payload: { startCommand: "x".repeat(2001) } })
    assert.equal(tooLong.statusCode, 400)

    const cwdTooLong = await app.inject({ method: "PUT", url: "/api/sidecars/svc", payload: { startCwd: "x".repeat(1001) } })
    assert.equal(cwdTooLong.statusCode, 400)
    await app.close()
  })
})

describe("start action", () => {
  it("is accepted by the actions endpoint", async () => {
    const calls: string[] = []
    const app = createApp(async (action, ids) => {
      calls.push(action)
      return ids.map((id) => ({ id, ok: true, status: "running" as const }))
    })
    const response = await app.inject({ method: "POST", url: "/api/sidecars/actions", payload: { action: "start", ids: ["a"] } })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(calls, ["start"])
    await app.close()
  })
})
