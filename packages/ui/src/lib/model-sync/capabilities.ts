/**
 * Capability source reconciliation (SCR-2026-12-05-001, TECH_NOTES §1).
 *
 * The model picker resolves per-model capabilities from two sources:
 *
 *   1. Engine `/config/providers` `model.capabilities` — PRIMARY. Authoritative
 *      for every listed model, including `source:"api"` live-probed providers
 *      (e.g. `opencode`) that the model-sync cache never touches.
 *   2. CodeNomad model-sync cache — ADDITIVE. Carries status/availability and
 *      may refine a flag the engine left unset. It MUST NOT downgrade an engine
 *      `true` to `false` (I-4).
 *
 * The merge rule (TECH_NOTES §1.2), per flag `f`:
 *
 *   merged.f = engine.f ?? cache.f ?? undefined
 *
 * The helper returns `undefined` only when **both** sources are silent on every
 * flag (the `unknown` sentinel, §1.3). If any source set any flag, it returns a
 * full `ModelCapabilities` with the unspoken flags defaulted to `false` — an
 * explicit "not known to be supported", semantically distinct from the
 * whole-row `undefined`.
 *
 * Invariants enforced (I-1..I-5):
 *  - I-1: a missing cache entry never erases engine capabilities.
 *  - I-2: an engine `toolcall:true` model keeps tool-calling indication
 *         regardless of cache state (availability gating is separate).
 *  - I-3: `undefined` (both silent) vs `false` (explicit unsupported) are
 *         distinguishable.
 *  - I-4: cache refines, never contradicts (engine `true`/`false` always wins).
 *  - I-5: strict typing — no `as any` / `as unknown as ModelCapabilities`.
 */

import type { ModelCapabilities } from '../../types/session'

/** The six capability flags the picker renders, in stable order. */
const CAPABILITY_FLAGS = [
  'tools',
  'image',
  'video',
  'reasoning',
  'audio',
  'cloud',
] as const satisfies readonly (keyof ModelCapabilities)[]

/**
 * Structural view of the OpenCode engine `model.capabilities` shape
 * (`@opencode-ai/sdk` `Model['capabilities']`). Only the fields we map are
 * declared, so the helper stays pure and testable without importing the SDK.
 * The SDK type is structurally assignable to this interface.
 */
export interface EngineCapabilitiesLike {
  toolcall?: boolean
  reasoning?: boolean
  attachment?: boolean
  input?: {
    image?: boolean
    video?: boolean
    audio?: boolean
  }
  output?: {
    image?: boolean
    video?: boolean
    audio?: boolean
  }
}

/**
 * Map the engine's `model.capabilities` (SDK shape) into the picker's
 * `ModelCapabilities` flag set. `cloud` is intentionally left unset — the
 * engine does not report hosted-vs-local, so the cache (or the §1.3 default)
 * fills it. Returns a `Partial` so the merge helper can still distinguish
 * "engine did not speak to this flag" from an explicit boolean.
 *
 *   tools    ← toolcall
 *   reasoning← reasoning
 *   image    ← input.image ?? attachment      (modality primary, attachment fallback)
 *   video    ← input.video
 *   audio    ← input.audio
 *   cloud    ← (engine silent)
 */
export function engineCapabilitiesFromSdk(
  sdk: EngineCapabilitiesLike | undefined,
): Partial<ModelCapabilities> | undefined {
  if (!sdk) return undefined
  return {
    tools: sdk.toolcall,
    reasoning: sdk.reasoning,
    image: sdk.input?.image ?? sdk.attachment,
    video: sdk.input?.video,
    audio: sdk.input?.audio,
    // `cloud` is not reported by the engine; left undefined for cache refinement.
  }
}

/**
 * Pick the known capability flags out of a model-sync cache record
 * (`Record<string, boolean>`), ignoring any unknown keys. Returns `undefined`
 * when the record is absent or carries none of the known flags, so the merge
 * helper treats a silent cache correctly (I-1).
 */
export function cacheCapabilitiesFromRecord(
  record: Record<string, boolean> | undefined,
): Partial<ModelCapabilities> | undefined {
  if (!record) return undefined
  const picked: Partial<ModelCapabilities> = {}
  for (const flag of CAPABILITY_FLAGS) {
    if (flag in record) {
      picked[flag] = record[flag]
    }
  }
  return Object.keys(picked).length > 0 ? picked : undefined
}

/**
 * Merge engine (primary) and cache (additive) capabilities per TECH_NOTES §1.2.
 *
 * For each flag: `engine.f ?? cache.f ?? undefined`. Engine always wins when it
 * spoke (true or false); cache only fills flags the engine left unset. Returns
 * `undefined` only when both sources are silent on every flag (the `unknown`
 * sentinel, §1.3); otherwise a full `ModelCapabilities` with unspoken flags
 * defaulted to `false`.
 */
export function mergeCapabilities(
  engine?: Partial<ModelCapabilities>,
  cache?: Partial<ModelCapabilities>,
): ModelCapabilities | undefined {
  let anySet = false
  const result: ModelCapabilities = {
    tools: false,
    image: false,
    video: false,
    reasoning: false,
    audio: false,
    cloud: false,
  }

  for (const flag of CAPABILITY_FLAGS) {
    const value = engine?.[flag] ?? cache?.[flag]
    if (value !== undefined) {
      anySet = true
      result[flag] = value
    }
  }

  return anySet ? result : undefined
}
