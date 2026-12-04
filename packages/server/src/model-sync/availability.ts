/**
 * Pure signal -> ModelAvailability normalizer (SCR-2026-12-04-001, TASK T2).
 *
 * Implements the server-side source precedence from SCR §4.2:
 *   1. Retry-After on a 429 (numeric seconds or HTTP-date)
 *   2. reset header on 429/402 (provider-specific, e.g. x-ratelimit-reset*)
 *   3. OpenRouter /api/v1/key credit/quota state (remainingCredits)
 *   4. other providers: best-effort; absence of data -> unknown/selectable
 *
 * No fetch, no clock reads at import time: `checkedAt` is injected so a test
 * with `Retry-After: 120` can assert `availableAt === now + 120000` exactly.
 */

import type { ModelAvailability } from '../../../ui/src/types/session'
import {
  availableAvailability,
  emptyAvailability,
  unavailableAvailability,
} from '../../../ui/src/lib/model-sync/availability'

/** Parsed shape of OpenRouter's GET /api/v1/key response. */
export interface OpenRouterKeyInfo {
  remainingCredits: number | null
  exhausted: boolean
  quotaExhausted: boolean
}

export type AvailabilityHeaders = Record<string, string | string[] | undefined>

export interface AvailabilitySignals {
  statusCode?: number
  headers?: AvailabilityHeaders
  key?: OpenRouterKeyInfo | null
  checkedAt: number
}

function lowercaseHeaders(headers: AvailabilityHeaders): AvailabilityHeaders {
  const out: AvailabilityHeaders = {}
  for (const [name, value] of Object.entries(headers)) out[name.toLowerCase()] = value
  return out
}

function firstValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

/** Numeric seconds, unix seconds, epoch ms, or HTTP-date -> absolute epoch ms. */
function resetValueToEpochMs(raw: string, checkedAt: number): number | null {
  const value = raw.trim()
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const n = Number(value)
    if (!Number.isFinite(n)) return null
    if (n < 1e6) return checkedAt + Math.round(n * 1000) // seconds, may be fractional
    if (n < 1e12) return Math.round(n * 1000) // unix seconds
    return Math.round(n) // already epoch ms
  }
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/** Retry-After -> offset from checkedAt (numeric seconds, or an HTTP-date). */
export function parseRetryAfterMs(raw: string, checkedAt: number): number | null {
  const value = raw.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed - checkedAt
}

function resetHeaderMs(headers: AvailabilityHeaders, checkedAt: number): number | null {
  for (const [name, value] of Object.entries(headers)) {
    if (!name.includes('reset')) continue
    const raw = firstValue(value)
    if (raw == null) continue
    const ms = resetValueToEpochMs(raw, checkedAt)
    if (ms != null) return ms
  }
  return null
}

export function normalizeAvailability(signals: AvailabilitySignals): ModelAvailability {
  const checkedAt = signals.checkedAt
  const headers = lowercaseHeaders(signals.headers ?? {})

  // 1/2 — 429: Retry-After wins, then a reset header, then no restart time.
  if (signals.statusCode === 429) {
    const retryRaw = firstValue(headers['retry-after'])
    if (retryRaw != null) {
      const retryAfterMs = parseRetryAfterMs(retryRaw, checkedAt)
      if (retryAfterMs != null) {
        return unavailableAvailability('rate_limited', 'response_429', checkedAt, {
          retryAfterMs,
          availableAt: checkedAt + retryAfterMs,
        })
      }
    }
    const resetMs = resetHeaderMs(headers, checkedAt)
    if (resetMs != null) {
      return unavailableAvailability('rate_limited', 'response_429', checkedAt, {
        availableAt: resetMs,
        retryAfterMs: Math.max(0, resetMs - checkedAt),
      })
    }
    return unavailableAvailability('rate_limited', 'response_429', checkedAt)
  }

  // 2 — 402: insufficient funds; a reset header may still advertise a time.
  if (signals.statusCode === 402) {
    const resetMs = resetHeaderMs(headers, checkedAt)
    return unavailableAvailability('insufficient_funds', 'response_402', checkedAt, {
      availableAt: resetMs,
      retryAfterMs: resetMs == null ? null : Math.max(0, resetMs - checkedAt),
    })
  }

  // 3 — OpenRouter key state. Exhausted free tokens have no reset time.
  if (signals.key) {
    if (signals.key.exhausted) {
      return unavailableAvailability(
        signals.key.quotaExhausted ? 'quota_exhausted' : 'out_of_credits',
        'openrouter_key',
        checkedAt,
        { remainingCredits: signals.key.remainingCredits },
      )
    }
    if (signals.key.remainingCredits != null) {
      return { ...availableAvailability(checkedAt), remainingCredits: signals.key.remainingCredits }
    }
  }

  // A clean 2xx probe is a real recovery signal; everything else is no-data.
  if (signals.statusCode != null && signals.statusCode >= 200 && signals.statusCode < 300) {
    return availableAvailability(checkedAt)
  }
  return emptyAvailability(checkedAt)
}
