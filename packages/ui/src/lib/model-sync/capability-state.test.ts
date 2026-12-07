import { test } from "node:test"
import assert from "node:assert/strict"

import { classifyCapabilityState, isWholeRowUnknown } from "./capability-state"
import type { ModelCapabilities } from "../../types/session"

const full: ModelCapabilities = {
  tools: true,
  image: false,
  video: true,
  reasoning: false,
  audio: true,
  cloud: false,
}

test("classifyCapabilityState returns 'unknown' for every flag when capabilities === undefined", () => {
  assert.equal(classifyCapabilityState(undefined, "tools"), "unknown")
  assert.equal(classifyCapabilityState(undefined, "image"), "unknown")
  assert.equal(classifyCapabilityState(undefined, "cloud"), "unknown")
})

test("classifyCapabilityState returns 'supported' for true flags", () => {
  assert.equal(classifyCapabilityState(full, "tools"), "supported")
  assert.equal(classifyCapabilityState(full, "video"), "supported")
  assert.equal(classifyCapabilityState(full, "audio"), "supported")
})

test("classifyCapabilityState returns 'unsupported' for false flags", () => {
  assert.equal(classifyCapabilityState(full, "image"), "unsupported")
  assert.equal(classifyCapabilityState(full, "reasoning"), "unsupported")
  assert.equal(classifyCapabilityState(full, "cloud"), "unsupported")
})

test("isWholeRowUnknown is true only for undefined", () => {
  assert.equal(isWholeRowUnknown(undefined), true)
  assert.equal(isWholeRowUnknown(full), false)
  // Even an all-false object is NOT whole-row unknown — it has data.
  const allFalse: ModelCapabilities = {
    tools: false,
    image: false,
    video: false,
    reasoning: false,
    audio: false,
    cloud: false,
  }
  assert.equal(isWholeRowUnknown(allFalse), false)
})
