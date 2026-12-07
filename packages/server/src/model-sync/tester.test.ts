import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { before, describe, it } from "node:test"

// tester imports the service, which reads ~/.config/codenomad and opencode.json
// on load; keep it away from the real ones.
const home = mkdtempSync(join(tmpdir(), "model-sync-tester-"))
process.env.HOME = home
process.env.XDG_DATA_HOME = join(home, "data")
process.chdir(home)

let tester: typeof import("./tester")
before(async () => {
  tester = await import("./tester")
})

describe("classifyError", () => {
  // Real messages from a batch run with no keys configured.
  const cases: Array<[string, string]> = [
    ["No cookie auth credentials found", "unknown"],
    ["x-api-key header is required", "unknown"],
    ["API key not valid. Please pass a valid API key.", "unknown"],
    ["HTTP 401: Unauthorized", "unknown"],
    ["The operation was aborted.", "unknown"],
    ["Unable to connect. Is the computer able to access the url?", "unknown"],
    ["HTTP 429: Too Many Requests", "unknown"],
    ["HTTP 503: Service Unavailable", "unknown"],
    ["HTTP 402: Payment Required", "insufficient_funds"],
    ["usage credits auto reload payment failed, update your payment method", "insufficient_funds"],
    ["HTTP 410: Gone", "error"],
    ["HTTP 404: Not Found", "error"],
  ]
  for (const [message, status] of cases) {
    it(`${message} -> ${status}`, () => {
      assert.equal(tester.classifyError(new Error(message)).status, status)
    })
  }

  it("labels timeouts and auth failures so the UI can tell them apart", () => {
    assert.match(tester.classifyError(new Error("The operation was aborted.")).details, /^Timeout/)
    assert.match(tester.classifyError(new Error("No cookie auth credentials found")).details, /^Authentication error/)
  })
})

describe("testModel without a key", () => {
  it("returns 'unknown' with a hint, without calling the provider", async () => {
    for (const name of ["OPENROUTER_API_KEY"]) delete process.env[name]
    const realFetch = globalThis.fetch
    let called = false
    globalThis.fetch = (async () => {
      called = true
      throw new Error("should not be called")
    }) as typeof fetch
    try {
      const result = await tester.testModel({ providerId: "openrouter", modelId: "openai/gpt-5" })
      assert.equal(called, false)
      assert.equal(result.status, "unknown")
      assert.match(result.errorDetails ?? "", /^No API key: set OPENROUTER_API_KEY/)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it("attaches recommendations with a docs link to the no-key result", async () => {
    for (const name of ["OPENROUTER_API_KEY"]) delete process.env[name]
    const result = await tester.testModel({ providerId: "openrouter", modelId: "openai/gpt-5" })
    const recs = result.recommendations ?? []
    assert.ok(recs.length > 0, "expected at least one recommendation")
    assert.ok(
      recs.some((r) => r.includes("https://openrouter.ai/settings/keys")),
      "expected the OpenRouter keys link",
    )
    assert.ok(
      recs.some((r) => r.includes("opencode auth login")),
      "expected the opencode auth login hint",
    )
  })
})

describe("unsupported classification", () => {
  const cases: Array<[string, boolean]> = [
    ["Model not found: HTTP 404: Not Found", true],
    ["Model retired: HTTP 410: Gone", true],
    ["Batch-only model, not usable for chat: cannot be used with the chat/completions endpoint", true],
    ["Blocked by your provider privacy settings: guardrail policy", true],
    ["Needs your own provider key (BYOK): BYOK required", true],
    ["Timeout: The operation was aborted.", false],
    ["Authentication error: HTTP 401: Unauthorized", false],
    ["Rate limited: HTTP 429: Too Many Requests", false],
    ["Insufficient funds: HTTP 402: Payment Required", false],
    ["Server error: HTTP 503: Service Unavailable", false],
    ["Network error: fetch failed", false],
  ]
  for (const [details, unsupported] of cases) {
    it(`${details.slice(0, 40)}... -> unsupported=${unsupported}`, () => {
      const result = tester.classifyError(new Error(details))
      assert.equal(result.unsupported ?? false, unsupported)
    })
  }
})

describe("buildRecommendations", () => {
  it("gives key-class results a console link and the env/config hints", () => {
    const recs = tester.buildRecommendations("openrouter", "unknown", "No API key: set OPENROUTER_API_KEY, add provider.openrouter.options.apiKey to opencode.json, or run `opencode auth login`")
    assert.ok(recs.some((r) => r.includes("https://openrouter.ai/settings/keys")))
    assert.ok(recs.some((r) => r.includes("OPENROUTER_API_KEY")))
  })

  it("gives insufficient_funds a billing link", () => {
    const recs = tester.buildRecommendations("anthropic", "insufficient_funds", "Insufficient credits: HTTP 402")
    assert.ok(recs.some((r) => r.includes("https://console.anthropic.com/settings/keys")))
  })

  it("gives batch-only/BYOK/privacy/not-found results a removal explanation", () => {
    assert.ok(
      tester.buildRecommendations("openrouter", "error", "Batch-only model, not usable for chat: x").some((r) => r.toLowerCase().includes("batch")),
    )
    assert.ok(
      tester.buildRecommendations("openrouter", "error", "Needs your own provider key (BYOK): x").some((r) => r.toLowerCase().includes("byok")),
    )
    assert.ok(
      tester.buildRecommendations("openrouter", "error", "Blocked by your provider privacy settings: x").some((r) => r.toLowerCase().includes("privacy")),
    )
    assert.ok(
      tester.buildRecommendations("openrouter", "error", "Model not found: x").some((r) => r.toLowerCase().includes("removed")),
    )
  })

  it("falls back to a generic troubleshooting link for unknown providers", () => {
    const recs = tester.buildRecommendations("some-new-provider", "unknown", "Timeout: x")
    assert.ok(recs.length > 0)
  })
})
