import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, describe, it } from 'node:test'

// service reads ~/.config/codenomad on load — keep it away from the real home.
const home = mkdtempSync(join(tmpdir(), 'model-sync-service-'))
process.env.HOME = home
process.env.XDG_DATA_HOME = join(home, 'data')
process.chdir(home)

let service: typeof import('./service')
let routes: typeof import('./routes')
before(async () => {
  service = await import('./service')
  routes = await import('./routes')
})

const PROVIDER = 'anthropic'
const MODEL = 'claude-sonnet-4-5-20250929'
const NOW = 1_800_000_000_000
const REMOVED_FILE = join(home, '.config', 'codenomad', 'model-sync-removed.json')
const CONFIG_FILE = join(home, 'opencode.json')
const FALLBACK_FILE = join(home, '.config', 'codenomad', 'model-availability.json')

function writeOpencodeFixture(): void {
  writeFileSync(CONFIG_FILE, JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    provider: {
      anthropic: {
        npm: '@ai-sdk/anthropic',
        models: {
          [MODEL]: {
            name: 'Pinned Sonnet',
            tool_call: true,
            reasoning: true,
            customField: 'pinned-by-agent',
          },
        },
      },
    },
  }, null, 2))
}

function readConfig(): any {
  return JSON.parse(readFileSync(CONFIG_FILE, 'utf-8'))
}

function markUnavailable(): void {
  service.applyModelTestResults([{
    providerId: PROVIDER,
    modelId: MODEL,
    status: 'unknown',
    errorDetails: 'Rate limited: HTTP 429',
    testedAt: NOW,
    statusCode: 429,
    headers: { 'retry-after': '120' },
  }])
}

async function seedCache(): Promise<void> {
  service.clearSyncCache()
  await service.syncProviderModels(PROVIDER, [])
}

describe('T3 — applyModelTestResults carries availability beside legacy status', () => {
  it('a 429 keeps legacy status "unknown" but carries rate_limited + Retry-After', async () => {
    await seedCache()
    const applied = service.applyModelTestResults([{
      providerId: PROVIDER,
      modelId: MODEL,
      status: 'unknown',
      errorDetails: 'Rate limited: HTTP 429',
      testedAt: NOW,
      statusCode: 429,
      headers: { 'retry-after': '120' },
    }])
    assert.equal(applied.applied, 1)

    const model = service.getCachedModelMap().get(`${PROVIDER}/${MODEL}`)
    assert.ok(model)
    assert.equal(model.status, 'unknown', 'legacy status literal must not change')
    assert.equal(model.availability?.status, 'unavailable')
    assert.equal(model.availability?.reason, 'rate_limited')
    assert.equal(model.availability?.source, 'response_429')
    assert.equal(model.availability?.availableAt, NOW + 120_000)
  })

  it('a 402 still maps to insufficient_funds (regression)', async () => {
    await seedCache()
    service.applyModelTestResults([{
      providerId: PROVIDER,
      modelId: MODEL,
      status: 'insufficient_funds',
      errorDetails: 'HTTP 402: Payment Required',
      testedAt: NOW,
    }])
    const availability = service.getCachedModelMap().get(`${PROVIDER}/${MODEL}`)?.availability
    assert.equal(availability?.reason, 'insufficient_funds')
    assert.equal(availability?.source, 'other')
  })
})

describe('T3 — re-sync never resets a blocking record to bare unknown', () => {
  it('preserves availability from previousMap after the cache TTL expires', async () => {
    await seedCache()
    service.applyModelTestResults([{
      providerId: PROVIDER,
      modelId: MODEL,
      status: 'unknown',
      errorDetails: 'Rate limited: HTTP 429',
      testedAt: NOW,
      statusCode: 429,
      headers: { 'retry-after': '120' },
    }])

    const realNow = Date.now
    Date.now = () => NOW + 6 * 60 * 1000 // past the 5-minute cache TTL
    try {
      const result = await service.syncProviderModels(PROVIDER, [])
      const model = result.models.find((m) => m.id === MODEL)
      assert.ok(model)
      assert.equal(model.status, 'unknown')
      assert.equal(model.availability?.reason, 'rate_limited')
      assert.equal(model.availability?.availableAt, NOW + 120_000)
    } finally {
      Date.now = realNow
    }
  })

  it('preserves availability carried on configured models', async () => {
    service.clearSyncCache()
    const blocking = {
      status: 'unavailable' as const,
      reason: 'rate_limited' as const,
      availableAt: NOW + 120_000,
      retryAfterMs: 120_000,
      remainingCredits: null,
      checkedAt: NOW,
      source: 'response_429' as const,
    }
    const result = await service.syncProviderModels(PROVIDER, [{
      id: MODEL,
      name: 'Claude Sonnet 4.5',
      availability: blocking,
    }])
    const model = result.models.find((m) => m.id === MODEL)
    assert.equal(model?.availability, blocking)
  })
})

describe('T3 — non-destructive removal list (AV-AC-11)', () => {
  it('marking a model unavailable does not touch model-sync-removed.json', async () => {
    await seedCache()
    const before = readFileSync(REMOVED_FILE, 'utf-8')
    service.applyModelTestResults([{
      providerId: PROVIDER,
      modelId: MODEL,
      status: 'unknown',
      errorDetails: 'Rate limited: HTTP 429',
      testedAt: NOW,
      statusCode: 429,
    }])
    const after = readFileSync(REMOVED_FILE, 'utf-8')
    assert.equal(after, before)
    assert.deepEqual(JSON.parse(after), {})
  })
})

describe('T4 — additive config marker + D-6 parser gate/fallback', () => {
  it('the OpenCode parser fixture accepts the additive availability field', () => {
    // Evidence for AV-AC-6: accepted -> opencode.json (fallback still implemented).
    assert.equal(service.validateAvailabilityConfigFixture(), true)
  })

  it('adds only the availability field and preserves a pinned model entry', async () => {
    writeOpencodeFixture()
    await seedCache()
    markUnavailable()

    const result = service.persistSyncedModelsToConfig()
    assert.equal(result.parserAccepted, true)
    assert.equal(result.availabilityLocation, 'opencode.json')

    const entry = readConfig().provider.anthropic.models[MODEL]
    assert.ok(entry, 'pinned model entry must survive')
    assert.equal(entry.customField, 'pinned-by-agent')
    assert.equal(entry.reasoning, true)
    assert.equal(entry.availability.reason, 'rate_limited')
    assert.equal(entry.availability.availableAt, NOW + 120_000)
    assert.deepEqual(Object.keys(entry).sort(), [
      'attachment', 'availability', 'cost', 'customField', 'limit', 'name', 'reasoning', 'tool_call',
    ].sort())

    const fallback = JSON.parse(readFileSync(FALLBACK_FILE, 'utf-8'))
    assert.equal(fallback.version, 1)
    assert.equal(fallback.availability[`${PROVIDER}/${MODEL}`].reason, 'rate_limited')
  })

  it('writes the marker to the sidecar file when the parser rejects the field', async () => {
    writeOpencodeFixture()
    await seedCache()
    markUnavailable()

    const rejectingGate = { accepts: (_json: string) => false }
    assert.equal(service.validateAvailabilityConfigFixture(rejectingGate), false)
    const result = service.persistSyncedModelsToConfig({ parserGate: rejectingGate })
    assert.equal(result.parserAccepted, false)
    assert.equal(result.availabilityLocation, 'model-availability.json')

    const configEntry = readConfig().provider.anthropic.models[MODEL]
    assert.ok(configEntry, 'entry survives even on the fallback path')
    assert.equal(configEntry.availability, undefined)
    const fallback = JSON.parse(readFileSync(FALLBACK_FILE, 'utf-8'))
    assert.equal(fallback.availability[`${PROVIDER}/${MODEL}`].reason, 'rate_limited')
  })

  it('clears the marker on recovery without deleting the model entry', async () => {
    writeOpencodeFixture()
    await seedCache()
    markUnavailable()
    service.persistSyncedModelsToConfig()

    service.applyModelTestResults([{
      providerId: PROVIDER,
      modelId: MODEL,
      status: 'available',
      testedAt: NOW + 60_000,
    }])
    service.persistSyncedModelsToConfig()

    const entry = readConfig().provider.anthropic.models[MODEL]
    assert.ok(entry)
    assert.equal(entry.availability, undefined)
    const fallback = JSON.parse(readFileSync(FALLBACK_FILE, 'utf-8'))
    assert.deepEqual(fallback.availability, {})
  })
})

describe('T6 — GET /api/model-sync/cached fixture (AV-AC-3/5)', () => {
  it('includes availability on the flat modelMap alongside the legacy status', async () => {
    await seedCache()
    markUnavailable()

    const response = await routes.handleGetCachedSync()
    const body = await response.json() as {
      modelMap: Record<string, {
        status: string
        availability?: { reason: string; source: string; availableAt: number | null }
      }>
    }
    const entry = body.modelMap[`${PROVIDER}/${MODEL}`]
    assert.ok(entry)
    assert.equal(entry.status, 'unknown', 'legacy status stays unchanged')
    assert.equal(entry.availability?.reason, 'rate_limited')
    assert.equal(entry.availability?.source, 'response_429')
    assert.equal(entry.availability?.availableAt, NOW + 120_000)
  })
})
