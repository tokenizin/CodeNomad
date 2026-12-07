import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { blocking } from '../../../ui/src/lib/model-sync/availability'
import {
  normalizeAvailability,
  parseRetryAfterMs,
  type OpenRouterKeyInfo,
} from './availability'
import { parseOpenRouterKey } from './providers/openrouter'

const NOW = 1_800_000_000_000

describe('normalizeAvailability — 429 Retry-After (T2 / AV-AC-5)', () => {
  it('maps numeric seconds to absolute now + seconds*1000', () => {
    const record = normalizeAvailability({
      statusCode: 429,
      headers: { 'retry-after': '120' },
      checkedAt: NOW,
    })
    assert.equal(record.reason, 'rate_limited')
    assert.equal(record.source, 'response_429')
    assert.equal(record.status, 'unavailable')
    assert.equal(record.availableAt, NOW + 120_000)
    assert.equal(record.retryAfterMs, 120_000)
    assert.equal(blocking(record), true)
  })

  it('maps an HTTP-date Retry-After to that absolute time', () => {
    const date = 'Wed, 21 Oct 2037 07:28:00 GMT'
    const record = normalizeAvailability({
      statusCode: 429,
      headers: { 'Retry-After': date },
      checkedAt: NOW,
    })
    assert.equal(record.availableAt, Date.parse(date))
    assert.equal(record.reason, 'rate_limited')
  })

  it('falls back to a reset header when Retry-After is absent', () => {
    const record = normalizeAvailability({
      statusCode: 429,
      headers: { 'x-ratelimit-reset': '30' },
      checkedAt: NOW,
    })
    assert.equal(record.availableAt, NOW + 30_000)
    assert.equal(record.source, 'response_429')
  })

  it('keeps a 429 blocking with no restart time when no header exists', () => {
    const record = normalizeAvailability({ statusCode: 429, checkedAt: NOW })
    assert.equal(record.reason, 'rate_limited')
    assert.equal(record.availableAt, null)
    assert.equal(blocking(record), true)
  })

  it('gives Retry-After precedence over reset headers and key data', () => {
    const key: OpenRouterKeyInfo = { remainingCredits: 5, exhausted: false, quotaExhausted: false }
    const record = normalizeAvailability({
      statusCode: 429,
      headers: { 'retry-after': '10', 'x-ratelimit-reset': '99' },
      key,
      checkedAt: NOW,
    })
    assert.equal(record.availableAt, NOW + 10_000)
    assert.equal(record.reason, 'rate_limited')
  })

  it('parseRetryAfterMs rejects garbage rather than fabricating a countdown', () => {
    assert.equal(parseRetryAfterMs('not-a-date', NOW), null)
  })
})

describe('normalizeAvailability — 402 / quota / credits (T2 / AV-AC-8, 9)', () => {
  it('maps 402 to insufficient_funds with response_402 source', () => {
    const record = normalizeAvailability({ statusCode: 402, checkedAt: NOW })
    assert.equal(record.reason, 'insufficient_funds')
    assert.equal(record.source, 'response_402')
    assert.equal(record.availableAt, null)
  })

  it('maps exhausted free-tier key credits to quota_exhausted', () => {
    const record = normalizeAvailability({
      key: { remainingCredits: 0, exhausted: true, quotaExhausted: true },
      checkedAt: NOW,
    })
    assert.equal(record.reason, 'quota_exhausted')
    assert.equal(record.source, 'openrouter_key')
    assert.equal(record.remainingCredits, 0)
    assert.equal(record.availableAt, null)
    assert.equal(blocking(record), true)
  })

  it('maps exhausted paid credits to out_of_credits', () => {
    const record = normalizeAvailability({
      key: { remainingCredits: 0, exhausted: true, quotaExhausted: false },
      checkedAt: NOW,
    })
    assert.equal(record.reason, 'out_of_credits')
  })

  it('treats a key with credits as available (not blocking)', () => {
    const record = normalizeAvailability({
      key: { remainingCredits: 12.5, exhausted: false, quotaExhausted: false },
      checkedAt: NOW,
    })
    assert.equal(record.status, 'available')
    assert.equal(record.remainingCredits, 12.5)
    assert.equal(blocking(record), false)
  })
})

describe('normalizeAvailability — no data (T2 / AV-AC-8)', () => {
  it('returns unknown/null and keeps the model selectable', () => {
    const record = normalizeAvailability({ checkedAt: NOW })
    assert.deepEqual(record, {
      status: 'unknown', reason: null, availableAt: null, retryAfterMs: null,
      remainingCredits: null, checkedAt: NOW, source: null,
    })
    assert.equal(blocking(record), false)
  })

  it('does not treat an empty header bag as data', () => {
    const record = normalizeAvailability({ headers: {}, checkedAt: NOW })
    assert.equal(record.reason, null)
    assert.equal(record.availableAt, null)
  })
})

describe('parseOpenRouterKey (T2 — key read parsing)', () => {
  it('computes remaining credits from limit minus usage', () => {
    const info = parseOpenRouterKey({ data: { limit: 10, usage: 3.5, is_free_tier: false } })
    assert.equal(info.remainingCredits, 6.5)
    assert.equal(info.exhausted, false)
  })

  it('flags exhausted free-tier quota and clamps negative remainders', () => {
    const info = parseOpenRouterKey({ data: { limit: 1, usage: 2, is_free_tier: true } })
    assert.equal(info.remainingCredits, 0)
    assert.equal(info.exhausted, true)
    assert.equal(info.quotaExhausted, true)
  })

  it('reports no data when limit or body is missing', () => {
    assert.deepEqual(parseOpenRouterKey({}), {
      remainingCredits: null, exhausted: false, quotaExhausted: false,
    })
  })
})
