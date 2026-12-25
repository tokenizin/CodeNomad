import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"

import {
  fetchOpenCodeLiveModels,
  parseOpenCodeLiveModels,
  transformOpenCodeLiveModels,
} from "./opencode-live"
import {
  fetchOpenCodeGoModels,
  getOpenCodeGoModels,
  OPENCODE_GO_MODELS,
  transformOpenCodeGoModels,
} from "./opencode-go"

/** Entries shaped like the real `GET https://opencode.ai/inference/go/openai/v1/models` answer. */
const LIVE_BODY = {
  object: "list",
  data: [
    {
      id: "deepseek-v4-pro",
      name: "DeepSeek V4 Pro",
      type: "chat",
      recommended_api: "chat-completions",
      modalities: { input: ["text"], output: ["text"] },
      capabilities: { tools: { supported: true }, reasoning: { supported: true } },
      limit: { context: 1_000_000, output: 384_000 },
      cost: { text: { input: { price: 0.66 }, output: { price: 1.98 } } },
    },
    {
      id: "grok-4.7",
      name: "Grok 4.7",
      type: "chat",
      recommended_api: "responses",
      modalities: { input: ["text", "image/jpeg", "image/png"], output: ["text"] },
      capabilities: { tools: { supported: true }, reasoning: { supported: true } },
      limit: { context: 500_000, output: 500_000 },
      cost: { text: { input: { price: 2 }, output: { price: 6 } } },
    },
    {
      id: "gemini-4-argon",
      name: "Gemini 4 Argon",
      type: "chat",
      // No recommended_api: fall back to the first declared API.
      api: { "generate-content": {}, interactions: {} },
      modalities: { input: ["text", "video/mp4", "audio/mp3"], output: ["text"] },
      capabilities: { tools: { supported: true }, reasoning: { supported: false } },
      limit: { context: 1_048_576, input: 900_000, output: 65_536 },
    },
    // Not chat models: sending these a chat request can only fail.
    { id: "text-embedding-3-small", type: "embedding", recommended_api: "embeddings", limit: { context: 8192 } },
    { id: "jev-1.14", type: "decision", recommended_api: "systemone", limit: { context: 64_000 } },
    // Noise the parser must survive.
    { id: "deepseek-v4-pro", type: "chat" },
    { type: "chat", name: "no id" },
    null,
    "garbage",
  ],
}

describe("parseOpenCodeLiveModels", () => {
  const models = parseOpenCodeLiveModels(LIVE_BODY)
  const byId = new Map(models.map((m) => [m.id, m]))

  it("keeps only chat models, once each", () => {
    assert.deepEqual(models.map((m) => m.id), ["deepseek-v4-pro", "grok-4.7", "gemini-4-argon"])
  })

  it("reads limits, pricing and the API format", () => {
    const m = byId.get("deepseek-v4-pro")!
    assert.equal(m.apiFormat, "chat-completions")
    assert.equal(m.contextLength, 1_000_000)
    assert.equal(m.inputLength, 1_000_000, "input limit defaults to the context window")
    assert.equal(m.maxOutputTokens, 384_000)
    assert.equal(m.inputPricePerMillion, 0.66)
    assert.equal(m.outputPricePerMillion, 1.98)
    assert.equal(byId.get("grok-4.7")!.apiFormat, "responses")
    assert.equal(byId.get("gemini-4-argon")!.inputLength, 900_000)
  })

  it("falls back to the first declared api when recommended_api is absent", () => {
    assert.equal(byId.get("gemini-4-argon")!.apiFormat, "generate-content")
  })

  it("derives capabilities from capabilities + modalities", () => {
    assert.deepEqual(byId.get("deepseek-v4-pro")!.capabilities, {
      tools: true, image: false, video: false, reasoning: true, audio: false, cloud: true,
    })
    assert.equal(byId.get("grok-4.7")!.capabilities.image, true)
    const gemini = byId.get("gemini-4-argon")!.capabilities
    assert.equal(gemini.video, true)
    assert.equal(gemini.audio, true)
    assert.equal(gemini.reasoning, false)
  })

  it("returns nothing for a malformed body", () => {
    assert.deepEqual(parseOpenCodeLiveModels(null), [])
    assert.deepEqual(parseOpenCodeLiveModels({ data: "nope" }), [])
  })

  it("transforms into SyncedModel payloads that carry the api format", () => {
    const [first] = transformOpenCodeLiveModels("opencode-go", models)
    assert.equal(first.providerId, "opencode-go")
    assert.deepEqual(first.limit, { context: 1_000_000, input: 1_000_000, output: 384_000 })
    assert.deepEqual(first.cost, { input: 0.66, output: 1.98 })
    assert.equal(first.apiFormat, "chat-completions")
  })
})

describe("fetchOpenCodeLiveModels", () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })
  const stub = (impl: typeof fetch) => {
    globalThis.fetch = impl
  }
  const options = { url: "https://example.test/models", label: "Test" }

  it("returns the parsed chat models and sends the key when given", async () => {
    let auth: string | null = null
    stub((async (_url: unknown, init?: RequestInit) => {
      auth = new Headers(init?.headers).get("authorization")
      return Response.json(LIVE_BODY)
    }) as typeof fetch)
    const result = await fetchOpenCodeLiveModels({ ...options, apiKey: "sk-test" })
    assert.equal(result.error, null)
    assert.equal(result.models?.length, 3)
    assert.equal(auth, "Bearer sk-test")
  })

  it("works without a key (the endpoint is public)", async () => {
    let auth: string | null = "unset"
    stub((async (_url: unknown, init?: RequestInit) => {
      auth = new Headers(init?.headers).get("authorization")
      return Response.json(LIVE_BODY)
    }) as typeof fetch)
    const result = await fetchOpenCodeLiveModels(options)
    assert.equal(result.models?.length, 3)
    assert.equal(auth, null)
  })

  it("reports HTTP errors, empty lists and network failures instead of throwing", async () => {
    stub((async () => new Response("down", { status: 503, statusText: "Service Unavailable" })) as typeof fetch)
    const http = await fetchOpenCodeLiveModels(options)
    assert.equal(http.models, null)
    assert.match(http.error ?? "", /503 Service Unavailable/)

    stub((async () => Response.json({ data: [] })) as typeof fetch)
    const empty = await fetchOpenCodeLiveModels(options)
    assert.equal(empty.models, null)
    assert.match(empty.error ?? "", /empty/)

    stub((async () => {
      throw new Error("ECONNREFUSED")
    }) as typeof fetch)
    const net = await fetchOpenCodeLiveModels(options)
    assert.equal(net.models, null)
    assert.match(net.error ?? "", /ECONNREFUSED/)
  })
})

describe("OpenCode Go model list", () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it("offline snapshot only holds chat models served on a known API, with real limits", () => {
    const ids = OPENCODE_GO_MODELS.map((m) => m.id)
    assert.equal(new Set(ids).size, ids.length, "ids are unique")
    assert.ok(OPENCODE_GO_MODELS.length >= 25, "snapshot covers the live list, not a handful of guesses")
    for (const retired of ["grok-4.5", "mimo-v2.5", "mimo-v2.5-pro"]) {
      assert.ok(!ids.includes(retired), `${retired} is not served by OpenCode Go`)
    }
    for (const m of OPENCODE_GO_MODELS) {
      assert.ok(m.contextLength >= 64_000, `${m.id} has a real context window`)
      assert.ok(m.apiFormat, `${m.id} names the API it is served on`)
    }
    assert.equal(OPENCODE_GO_MODELS.find((m) => m.id === "grok-4.7")?.apiFormat, "responses")
    assert.equal(OPENCODE_GO_MODELS.find((m) => m.id === "claude-haiku-5-5")?.apiFormat, "messages")
  })

  it("a successful live fetch replaces the snapshot; a failed one keeps the last good list", async () => {
    globalThis.fetch = (async () => Response.json(LIVE_BODY)) as typeof fetch
    const ok = await fetchOpenCodeGoModels("sk-test")
    assert.equal(ok.error, null)
    assert.deepEqual(getOpenCodeGoModels().map((m) => m.id), ["deepseek-v4-pro", "grok-4.7", "gemini-4-argon"])
    assert.equal(transformOpenCodeGoModels(getOpenCodeGoModels())[1].apiFormat, "responses")

    globalThis.fetch = (async () => new Response("", { status: 500, statusText: "Boom" })) as typeof fetch
    const failed = await fetchOpenCodeGoModels("sk-test")
    assert.match(failed.error ?? "", /500/)
    assert.equal(getOpenCodeGoModels().length, 3, "still the last successful live list")
  })
})
