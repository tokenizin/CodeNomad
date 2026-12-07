/**
 * Pure availability helpers shared by the CodeNomad server, the config marker,
 * the ZenStack DB writer and the picker (SCR-2026-12-04-001, TASK T1).
 *
 * Dependency-free: no Solid, no fetch, no clock reads at import time. Every
 * helper takes `checkedAt` explicitly so tests can pin `now`.
 *
 * Invariants (architecture §2):
 *  - `blocking(a)` is the only picker gate; legacy `ModelStatus` is mirrored,
 *    not interpreted a second time.
 *  - `reason !== null` <=> `status === "unavailable"`. `status === "unknown"`
 *    means *no data*, never *unavailable*.
 *  - Absence of key/header data yields `emptyAvailability()` -> selectable.
 *  - A fresh availability record wins over a legacy derivation; a stale
 *    blocking record is carried across re-sync rather than reset to unknown.
 */

import type { ModelAvailability, ModelStatus } from '../../types/session'

export type AvailabilityReason = ModelAvailability['reason']
export type AvailabilitySource = ModelAvailability['source']

/** No probe data, or a clean result: never gating, never a fabricated countdown. */
export function emptyAvailability(checkedAt: number): ModelAvailability {
  return {
    status: 'unknown',
    reason: null,
    availableAt: null,
    retryAfterMs: null,
    remainingCredits: null,
    checkedAt,
    source: null,
  }
}

/** A clean probe result: selectable, with no blocking reason. */
export function availableAvailability(checkedAt: number): ModelAvailability {
  return { ...emptyAvailability(checkedAt), status: 'available' }
}

/** Build a blocking record. `reason` is never null here by construction. */
export function unavailableAvailability(
  reason: Exclude<AvailabilityReason, null>,
  source: AvailabilitySource,
  checkedAt: number,
  extra: Partial<Pick<ModelAvailability, 'availableAt' | 'retryAfterMs' | 'remainingCredits'>> = {},
): ModelAvailability {
  return {
    status: 'unavailable',
    reason,
    availableAt: extra.availableAt ?? null,
    retryAfterMs: extra.retryAfterMs ?? null,
    remainingCredits: extra.remainingCredits ?? null,
    checkedAt,
    source,
  }
}

/** The ONLY picker gate (architecture §2 invariant 1). */
export function blocking(availability: ModelAvailability | null | undefined): boolean {
  return availability?.status === 'unavailable'
}

/**
 * T6 read boundary: take availability from a `/api/model-sync/cached` flatMap
 * row unchanged. Absent data stays absent — the client never optimistically
 * un-blocks a model (SCR §4.2 / AV-AC-7).
 */
export function availabilityFromCachedModel(
  row: { availability?: ModelAvailability } | null | undefined,
): ModelAvailability | undefined {
  return row?.availability
}

const RATE_LIMIT_DETAILS = /rate limit|429|too many requests|throttle/i

/**
 * Derive a gating record from pre-existing sync rows so they keep working
 * without a migration (architecture §2 invariant 6). The legacy
 * `tester.classifyError` 429 path flattens to `status: "unknown"` with
 * `errorDetails: "Rate limited: ..."` — detect that here so a throttled model
 * is no longer masked as merely untested (SCR AV-AC-9). The legacy status
 * literals themselves are never changed.
 */
export function availabilityFromLegacy(
  model: { status?: ModelStatus; errorDetails?: string },
  checkedAt: number,
): ModelAvailability {
  if (model.status === 'error') {
    return unavailableAvailability('error', 'other', checkedAt)
  }
  if (model.status === 'insufficient_funds') {
    return unavailableAvailability('insufficient_funds', 'other', checkedAt)
  }
  if (RATE_LIMIT_DETAILS.test(model.errorDetails ?? '')) {
    return unavailableAvailability('rate_limited', 'response_429', checkedAt)
  }
  if (model.status === 'available') {
    return availableAvailability(checkedAt)
  }
  return emptyAvailability(checkedAt)
}

/**
 * A fresh availability record takes precedence over the legacy derivation,
 * except when the fresh record is "no data" (`unknown`, no reason) — in that
 * case a previous blocking record must survive the re-sync (SCR R-5).
 */
export function resolveAvailability(
  fresh: ModelAvailability | null | undefined,
  legacy: { status?: ModelStatus; errorDetails?: string; availability?: ModelAvailability },
  checkedAt: number,
): ModelAvailability {
  if (fresh && (blocking(fresh) || fresh.status === 'available')) return fresh
  if (legacy.availability && (blocking(legacy.availability) || legacy.availability.status === 'available')) {
    return legacy.availability
  }
  return availabilityFromLegacy(legacy, checkedAt)
}
