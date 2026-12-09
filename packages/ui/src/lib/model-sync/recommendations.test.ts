import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { localRecommendations } from "./recommendations"

describe("localRecommendations", () => {
  it("explains a reached usage limit, ahead of the generic billing text", () => {
    const recs = localRecommendations({ status: "insufficient_funds", errorDetails: "Usage limit reached (daily): x" })
    assert.match(recs.join(" "), /allowance/)
    assert.doesNotMatch(recs.join(" "), /credits or quota/)
  })

  it("explains desktop-only models", () => {
    const recs = localRecommendations({ status: "error", errorDetails: "Desktop app only: x" })
    assert.match(recs.join(" "), /desktop app/)
  })

  it("maps plain billing, missing key and timeout", () => {
    assert.match(localRecommendations({ status: "insufficient_funds", errorDetails: "Payment required" })[0], /credits or quota/)
    assert.match(localRecommendations({ status: "unknown", errorDetails: "No API key: set X" })[0], /API key/)
    assert.match(localRecommendations({ status: "unknown", errorDetails: "Timeout: aborted" })[0], /timeout/)
  })

  it("explains an embedding model instead of calling the result inconclusive", () => {
    const recs = localRecommendations({ status: "unknown", errorDetails: "Not verified: embedding model, it cannot acknowledge a chat prompt" })
    assert.match(recs.join(" "), /embedding model/i)
    assert.doesNotMatch(recs.join(" "), /inconclusive/)
  })

  it("does not claim a plain error was removed from the list", () => {
    const recs = localRecommendations({
      status: "error",
      errorDetails: "Model unavailable: no live endpoints for this model's version group: No endpoints available for any model in version group",
    })
    assert.doesNotMatch(recs.join(" "), /removed from the model list/)
    assert.match(recs.join(" "), /stays in the list until you remove it/)
  })

  it("has nothing to say for a healthy or never-tested row", () => {
    assert.deepEqual(localRecommendations({ status: "available" }), [])
    assert.deepEqual(localRecommendations({ status: "unknown" }), [])
  })
})
