import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { isInconclusiveProbeFailure, isSlowOrTransientProbeFailure } from "./inconclusive-probe"

describe("inconclusive probe helpers", () => {
  it("recognizes timeout, rate limit, server and network as inconclusive", () => {
    assert.equal(isInconclusiveProbeFailure("Timeout: The operation was aborted."), true)
    assert.equal(isInconclusiveProbeFailure("Rate limited: HTTP 429"), true)
    assert.equal(isInconclusiveProbeFailure("Server error: HTTP 500"), true)
    assert.equal(isInconclusiveProbeFailure("Network error: fetch failed"), true)
  })

  it("treats only delay/reachability failures as slow-or-transient for the available list", () => {
    assert.equal(isSlowOrTransientProbeFailure("Timeout: still loading"), true)
    assert.equal(isSlowOrTransientProbeFailure("Network error: econnrefused"), true)
    assert.equal(isSlowOrTransientProbeFailure("Rate limited: too many requests"), true)
    assert.equal(isSlowOrTransientProbeFailure("Server error: HTTP 500"), false)
    assert.equal(isSlowOrTransientProbeFailure("Authentication error: invalid key"), false)
    assert.equal(isSlowOrTransientProbeFailure("Not verified: empty reply"), false)
    assert.equal(isSlowOrTransientProbeFailure(undefined), false)
  })
})
