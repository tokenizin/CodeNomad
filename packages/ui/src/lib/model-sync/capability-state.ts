import type { ModelCapabilities } from "../../types/session"
import type { CapabilityKey } from "./filter-models"

/**
 * The three render states a capability flag can be in for a model row.
 *
 * - `unknown` — `Model.capabilities === undefined`; neither the engine nor the
 *   model-sync cache spoke on *any* flag. The whole row renders the
 *   "capability data unavailable" chip (SCR-2026-12-05-001 §1.3, two-tier
 *   decision).
 * - `unsupported` — `capabilities[key] === false`; explicitly not supported
 *   (or defaulted to `false` by `mergeCapabilities` when at least one flag was
 *   set). Renders a greyed, slashed icon.
 * - `supported` — `capabilities[key] === true`.
 */
export type CapabilityState = "supported" | "unsupported" | "unknown"

/**
 * Classify a single capability flag into its render state.
 *
 * Whole-row unknown (`capabilities === undefined`) is all-or-nothing: every
 * flag reports `unknown`. When the object exists, every flag is strictly
 * boolean, so the result is never `unknown` for an individual flag.
 */
export function classifyCapabilityState(
  capabilities: ModelCapabilities | undefined,
  key: CapabilityKey,
): CapabilityState {
  if (capabilities === undefined) return "unknown"
  return capabilities[key] ? "supported" : "unsupported"
}

/**
 * Whether the whole row should render the "capability data unavailable" chip
 * instead of per-flag icons. True iff no source spoke on any flag.
 */
export function isWholeRowUnknown(capabilities: ModelCapabilities | undefined): boolean {
  return capabilities === undefined
}
