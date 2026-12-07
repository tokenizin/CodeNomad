import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"

import { testModelViaOllama } from "./tester-ollama"

const realFetch = globalThis.fetch
let bodies: Array<Record<string, any>> = []

function mockOllama(handler: (body: Record<string, any>) => Response) {
  bodies = []
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"))
    bodies.push(body)
    return handler(body)
  }) as typeof fetch
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

afterEach(() => {
  globalThis.fetch = realFetch
})

const run = () => testModelViaOllama({ providerId: "ollama", modelId: "qwen3:8b", baseUrl: "http://ollama.test" })

describe("testModelViaOllama", () => {
  it("asks reasoning models to answer directly (think: false) and verifies the reply", async () => {
    mockOllama(() => json({ response: "OK", done_reason: "stop" }))
    const result = await run()
    assert.equal(bodies[0].think, false)
    assert.equal(result.status, "available")
    assert.equal(result.acknowledged, true)
  })

  it("retries once without the think flag when the model rejects it", async () => {
    mockOllama((body) =>
      "think" in body ? json({ error: '"qwen3:8b" does not support thinking' }, 400) : json({ response: "Ok.", done_reason: "stop" }),
    )
    const result = await run()
    assert.equal(bodies.length, 2)
    assert.equal("think" in bodies[1], false)
    assert.equal(result.status, "available")
  })

  it("does not retry for unrelated 400 errors", async () => {
    mockOllama(() => json({ error: "bad request" }, 400))
    const result = await run()
    assert.equal(bodies.length, 1)
    assert.notEqual(result.status, "available")
  })

  it("counts a reasoning-only reply as verified: the model ran, the budget went to thinking", async () => {
    mockOllama(() => json({ response: "", thinking: "The user wants me to say OK...", done_reason: "length" }))
    const result = await run()
    assert.equal(result.status, "available")
    assert.equal(result.acknowledged, true)
  })

  it("still reports a truly empty reply as not verified", async () => {
    mockOllama(() => json({ response: "", done_reason: "length" }))
    const result = await run()
    assert.equal(result.status, "unknown")
    assert.match(result.errorDetails ?? "", /empty reply/)
  })
})
