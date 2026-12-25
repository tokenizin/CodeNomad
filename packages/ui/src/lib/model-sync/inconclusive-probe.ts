/**
 * Probe outcomes that say nothing definitive about whether a model can answer.
 *
 * Model Sync's Dec 7 picker gate required a prompt acknowledgment. That is
 * still correct for definite failures (wrong reply, not found, billing). A
 * timeout, rate limit, or network/server blip is not: local models often need
 * a cold-load warm-up on the first prompt, and transient network delay is not
 * evidence the model should leave the available list or picker.
 */

/** Any inconclusive classifyError prefix (timeout / rate / server / network). */
export function isInconclusiveProbeFailure(errorDetails: string | undefined): boolean {
  if (!errorDetails) return false
  return /^(Timeout|Rate limited|Server error|Network error):/i.test(errorDetails.trim())
}

/**
 * Delay or reachability failures that must not exclude a model from the
 * available list / picker. Server errors stay out of this set: a 500 is still
 * inconclusive for demotion, but it is not treated as "available".
 */
export function isSlowOrTransientProbeFailure(errorDetails: string | undefined): boolean {
  if (!errorDetails) return false
  return /^(Timeout|Network error|Rate limited):/i.test(errorDetails.trim())
}
