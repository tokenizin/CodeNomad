import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  availabilityFromCachedModel,
  availabilityFromLegacy,
  availableAvailability,
  blocking,
  emptyAvailability,
  resolveAvailability,
  unavailableAvailability,
} from './availability'

const NOW = 1_800_000_000_000

describe('blocking (T1 — the single picker gate)', () => {
  it('gates only unavailable records', () => {
    assert.equal(blocking(unavailableAvailability('rate_limited', 'response_429', NOW)), true)
    assert.equal(blocking(emptyAvailability(NOW)), false)
    assert.equal(blocking(availableAvailability(NOW)), false)
    assert.equal(blocking(undefined), false)
    assert.equal(blocking(null), false)
  })

  it('does not read legacy status as a second gate', () => {
    // A 429 keeps legacy status "unknown" but carries a blocking availability.
    const legacyUnknown = { status: 'unknown' as const, errorDetails: 'Rate limited: HTTP 429' }
    assert.equal(blocking(availabilityFromLegacy(legacyUnknown, NOW)), true)
    assert.equal(blocking({ status: 'unknown' } as never), false)
  })
})

describe('availabilityFromLegacy (T1 — no-migration bridge)', () => {
  it('maps legacy error and insufficient_funds to blocking records', () => {
    const error = availabilityFromLegacy({ status: 'error', errorDetails: 'Model not found' }, NOW)
    assert.deepEqual(error, {
      status: 'unavailable', reason: 'error', availableAt: null, retryAfterMs: null,
      remainingCredits: null, checkedAt: NOW, source: 'other',
    })
    const funds = availabilityFromLegacy({ status: 'insufficient_funds' }, NOW)
    assert.equal(funds.reason, 'insufficient_funds')
    assert.equal(funds.status, 'unavailable')
  })

  it('detects a flattened 429 without changing its legacy status literal', () => {
    const record = availabilityFromLegacy(
      { status: 'unknown', errorDetails: 'Rate limited: HTTP 429: Too Many Requests' },
      NOW,
    )
    assert.equal(record.reason, 'rate_limited')
    assert.equal(record.source, 'response_429')
    assert.equal(record.status, 'unavailable')
    assert.equal(record.availableAt, null)
  })

  it('treats unknown/testing and no data as selectable', () => {
    for (const status of ['unknown', 'testing', 'available'] as const) {
      const record = availabilityFromLegacy({ status }, NOW)
      assert.equal(blocking(record), false, `${status} must stay selectable`)
      assert.equal(record.reason, null)
    }
    const noData = availabilityFromLegacy({}, NOW)
    assert.equal(noData.status, 'unknown')
    assert.equal(noData.availableAt, null)
  })
})

describe('availableAt is absolute, never a duration (T1 invariant 3)', () => {
  it('carries epoch ms verbatim', () => {
    const record = unavailableAvailability('rate_limited', 'response_429', NOW, {
      availableAt: NOW + 120_000,
      retryAfterMs: 120_000,
    })
    assert.equal(record.availableAt, NOW + 120_000)
    assert.equal(record.availableAt - NOW, record.retryAfterMs)
  })
})

describe('availabilityFromCachedModel (T6 — cache -> store pass-through)', () => {
  it('returns the cached record by identity, unchanged', () => {
    const cached = unavailableAvailability('rate_limited', 'response_429', NOW, { availableAt: NOW + 120_000 })
    assert.equal(availabilityFromCachedModel({ availability: cached }), cached)
    assert.equal(availabilityFromCachedModel(undefined), undefined)
    assert.equal(availabilityFromCachedModel(null), undefined)
    assert.equal(availabilityFromCachedModel({}), undefined)
  })

  it('never invents a record when the flatMap row has no data', () => {
    const result = availabilityFromCachedModel({ availability: undefined })
    assert.equal(result, undefined)
    assert.equal(blocking(result), false)
  })
})

describe('resolveAvailability (T1 — fresh wins, stale blocking survives re-sync)', () => {
  it('prefers a fresh blocking record', () => {
    const fresh = unavailableAvailability('rate_limited', 'response_429', NOW, { availableAt: NOW + 120_000 })
    const result = resolveAvailability(fresh, { status: 'unknown', errorDetails: 'Rate limited: 429' }, NOW)
    assert.equal(result, fresh)
  })

  it('keeps a previous blocking record when a re-sync yields no data', () => {
    const stale = availabilityFromLegacy({ status: 'unknown', errorDetails: 'Rate limited: HTTP 429' }, NOW - 10_000)
    const result = resolveAvailability(emptyAvailability(NOW), { status: 'unknown', availability: stale }, NOW)
    assert.equal(result, stale)
    assert.equal(blocking(result), true)
  })

  it('clears a blocking record on a genuine clean result', () => {
    const stale = availabilityFromLegacy({ status: 'error' }, NOW - 10_000)
    const result = resolveAvailability(availableAvailability(NOW), { status: 'unknown', availability: stale }, NOW)
    assert.equal(result.status, 'available')
    assert.equal(blocking(result), false)
  })
})
