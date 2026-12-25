import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, describe, it } from "node:test"

// tester + service read ~/.config/codenomad and opencode.json on load; keep them
// away from the real ones. These must be set before the dynamic imports below.
const home = mkdtempSync(join(tmpdir(), "model-sync-tester-opencode-"))
process.env.HOME = home
process.env.XDG_DATA_HOME = join(home, "data")
process.env.OPENCODE_API_KEY = "sk-test"
process.env.CODENOMAD_MODELS_CATALOG = join(home, "no-such-catalog.json")
process.chdir(home)
// findOpencodeJson searches upward from cwd and $HOME, but its last fallbacks
// climb out of this repo — where a real ~/starworld/opencode.json can supply a
// stale baseURL. Plant an empty provider map at the first $HOME candidate so the
// test always exercises the built-in canonical bases.
mkdirSync(join(home, "starworld"), { recursive: true })
writeFileSync(join(home, "starworld", "opencode.json"), JSON.stringify({ provider: {} }))

let tester: typeof import("./tester")
let service: typeof import("./service")

const model = (id: string, api: string, type = "chat") => ({
  id,
  name: id,
  type,
  recommended_api: api,
  capabilities: { tools: { supported: true }, reasoning: { supported: true } },
  limit: { context: 1_000_000, output: 100_000 },
})

// What the Go endpoint serves: one model per API surface, plus a non-chat entry.
const GO_BODY = {
  data: [
    model("deepseek-v4-pro", "chat-completions"),
    model("grok-4.7", "responses"),
    model("claude-haiku-5-5", "messages"),
    model("minimax-m3.1-flash", "chat-completions"), // name starts with "minimax" but is NOT a /messages model
    model("gemini-4-argon", "interactions"),
    model("text-embedding-3-small", "embeddings", "embedding"),
  ],
}

/** A well-formed "OK" reply on the API surface the URL names. */
const replyFor = (url: string) =>
  url.endsWith("/messages")
    ? { content: [{ type: "text", text: "OK" }], stop_reason: "end_turn" }
    : url.endsWith("/responses")
      ? { output: [{ type: "message", content: [{ type: "output_text", text: "OK" }] }] }
      : { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }

const realFetch = globalThis.fetch
let calls: Array<{ url: string; body: any; headers: Headers }> = []

before(async () => {
  tester = await import("./tester")
  service = await import("./service")
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/models")) {
      return Response.json(GO_BODY)
    }
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init?.headers) })
    return Response.json(replyFor(url))
  }) as typeof fetch
  await service.syncProviderModels("opencode-go", [])
  await service.syncProviderModels("opencode", [])
})

after(() => {
  globalThis.fetch = realFetch
})

const testCall = async (providerId: string, modelId: string) => {
  calls = []
  const result = await tester.testModel({ providerId, modelId, timeoutMs: 2000 })
  return { result, call: calls[0] }
}

describe("OpenCode sync", () => {
  it("opencode-go keeps chat models only and records each model's API", () => {
    const go = service.getCachedSyncResults().find((r) => r.providerId === "opencode-go")!
    assert.deepEqual(
      go.models.map((m) => [m.id, m.apiFormat]),
      [
        ["deepseek-v4-pro", "chat-completions"],
        ["grok-4.7", "responses"],
        ["claude-haiku-5-5", "messages"],
        ["minimax-m3.1-flash", "chat-completions"],
        ["gemini-4-argon", "interactions"],
      ],
    )
    assert.ok(go.models.every((m) => m.source === "live"))
  })

  it("opencode syncs from the live list even when the local catalog file is missing", () => {
    const live = service.getCachedSyncResults().find((r) => r.providerId === "opencode")!
    assert.equal(live.models.length, 5)
    assert.deepEqual(live.errors, [])
  })
})

describe("OpenCode model testing", () => {
  it("routes each model to the endpoint its API format names", async () => {
    const chat = await testCall("opencode-go", "deepseek-v4-pro")
    assert.equal(chat.call.url, "https://opencode.ai/inference/go/openai/v1/chat/completions")
    assert.equal(chat.result.status, "available")

    const responses = await testCall("opencode-go", "grok-4.7")
    assert.equal(responses.call.url, "https://opencode.ai/inference/go/openai/v1/responses")
    assert.equal(responses.call.body.model, "grok-4.7")
    assert.ok(responses.call.body.input, "Responses API takes `input`, not `messages`")
    assert.equal(responses.call.body.messages, undefined)
    assert.ok(responses.call.body.max_output_tokens >= 16)
    assert.equal(responses.result.status, "available")

    const messages = await testCall("opencode-go", "claude-haiku-5-5")
    // Anthropic-shaped models live on the Anthropic sibling of the OpenAI base;
    // under `/openai/v1/messages` OpenCode answers 404.
    assert.equal(messages.call.url, "https://opencode.ai/inference/go/anthropic/v1/messages")
    assert.equal(messages.result.status, "available")
  })

  it("does not send minimax-m3.1-flash to /messages just because of its name", async () => {
    const { call } = await testCall("opencode-go", "minimax-m3.1-flash")
    assert.equal(call.url, "https://opencode.ai/inference/go/openai/v1/chat/completions")
  })

  it("sends the session header OpenCode requires, with the key", async () => {
    const { call } = await testCall("opencode-go", "deepseek-v4-pro")
    assert.match(call.headers.get("x-opencode-session") ?? "", /^ses_[0-9a-f]{32}$/)
    assert.equal(call.headers.get("authorization"), "Bearer sk-test")
  })

  it("leaves an API it cannot probe as unverified instead of failing or removing the model", async () => {
    const { result, call } = await testCall("opencode-go", "gemini-4-argon")
    assert.equal(call, undefined, "no request is sent")
    assert.equal(result.status, "unknown")
    assert.match(result.errorDetails ?? "", /^Not verified/)
    assert.ok(!result.unsupported)
  })

  it("tests opencode models instead of rejecting the provider", async () => {
    const { result, call } = await testCall("opencode", "deepseek-v4-pro")
    assert.equal(call.url, "https://opencode.ai/inference/openai/v1/chat/completions")
    assert.equal(call.headers.get("authorization"), "Bearer sk-test")
    assert.equal(result.status, "available")
    assert.doesNotMatch(result.errorDetails ?? "", /Unsupported provider/)
  })

  it("routes opencode Anthropic models to the Anthropic base", async () => {
    // Regression: Claude/Qwen models were probed at
    // `/inference/openai/v1/messages` (404), so every one of them was reported
    // as an error instead of available.
    const { result, call } = await testCall("opencode", "claude-haiku-5-5")
    assert.equal(call.url, "https://opencode.ai/inference/anthropic/v1/messages")
    assert.equal(result.status, "available")
  })

  it("classifies an error response with a null body instead of crashing", async () => {
    // Regression: an empty/null error body made `(await response.json()).error`
    // throw a TypeError under Bun, surfacing as "null is not an object" rather
    // than an HTTP status.
    globalThis.fetch = (async (input: unknown) => {
      if (String(input).endsWith("/models")) return Response.json(GO_BODY)
      return new Response("null", { status: 404, headers: { "content-type": "application/json" } })
    }) as typeof fetch
    try {
      const result = await tester.testModel({ providerId: "opencode", modelId: "deepseek-v4-pro", timeoutMs: 2000 })
      assert.equal(result.status, "error")
      assert.doesNotMatch(result.errorDetails ?? "", /is not an object/)
      assert.match(result.errorDetails ?? "", /404/)
    } finally {
      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/models")) return Response.json(GO_BODY)
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init?.headers) })
        return Response.json(replyFor(url))
      }) as typeof fetch
    }
  })

  it("retries without temperature when the model only accepts one value", async () => {
    // OpenCode's amazon-ergo-1.0 answered 400 "This model accepts 'temperature'
    // only with the value 1", which is a quirk of the probe, not a dead model.
    let attempts = 0
    const bodies: any[] = []
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith("/models")) return Response.json(GO_BODY)
      attempts += 1
      bodies.push(init?.body ? JSON.parse(String(init.body)) : null)
      if (attempts === 1) {
        return Response.json(
          { error: { message: "Upstream request failed: [invalid_value] Invalid value: 0. This model accepts 'temperature' only with the value 1" } },
          { status: 400 },
        )
      }
      return Response.json(replyFor(url))
    }) as typeof fetch
    try {
      const result = await tester.testModel({ providerId: "opencode", modelId: "deepseek-v4-pro", timeoutMs: 2000 })
      assert.equal(result.status, "available")
      assert.equal(attempts, 2, "one retry, then stop")
      assert.equal(bodies[0].temperature, 0)
      assert.ok(!("temperature" in bodies[1]), "the retry omits temperature so the provider uses its default")
    } finally {
      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith("/models")) return Response.json(GO_BODY)
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init?.headers) })
        return Response.json(replyFor(url))
      }) as typeof fetch
    }
  })

  it("resolveApiFormat falls back to the legacy Go heuristic for models never synced", () => {
    assert.equal(tester.resolveApiFormat("opencode-go", "qwen9-unsynced"), "messages")
    assert.equal(tester.resolveApiFormat("opencode-go", "never-heard-of-it"), "chat-completions")
    assert.equal(tester.resolveApiFormat("openrouter", "qwen/qwen3"), "chat-completions")
  })
})
