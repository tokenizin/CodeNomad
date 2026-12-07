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

    for (const payload of [{ action: "kill", ids: ["a"] }, { action: "stop", ids: [] }, { action: "stop" }, {}]) {
      const response = await app.inject({ method: "POST", url: "/api/sidecars/actions", payload })
      assert.equal(response.statusCode, 400, JSON.stringify(payload))
    }
    assert.equal(called, false)
    await app.close()
  })
})
