/**
 * SCR-2026-12-05-001 (T5) — unit tests for the `/config/providers` redaction.
 *
 * `GET /api/local-engine/providers` wraps the engine route server-side and uses
 * `redactProvidersResponse` / `redactErrorBody` to strip secret fields for
 * non-owner callers. These tests cover the policy in TECH_NOTES §2 Q3:
 *   - owner → raw values unchanged
 *   - non-owner → `key`/`apiKey`/`authorization` → `"[redacted]"`, `hasKey: true`
 *   - non-owner → secret-shaped header values → `"[redacted]"`
 *   - non-owner → error/echo paths redacted
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  REDACTED,
  redactProvidersResponse,
  redactErrorBody,
} from './local-engine-redaction'

const RAW_KEY = 'oc_sk_test-0o8s-rgt-abcdef123456'

function enginePayload(): { providers: Array<Record<string, unknown>>; default: Record<string, string> } {
  return {
    providers: [
      {
        id: 'opencode',
        name: 'OpenCode',
        source: 'api',
        env: ['OPENCODE_API_KEY'],
        key: RAW_KEY,
        options: {
          baseURL: 'https://opencode.ai/inference/openai/v1',
          headers: {
            Authorization: `Bearer ${RAW_KEY}`,
            'X-Custom': 'xai-test-secret-prefix',
            'X-Trace': 'trace-id-123',
          },
        },
        models: {
          'opencode/ctx-1m': {
            id: 'opencode/ctx-1m',
            name: 'Ctx ~1.0M',
            capabilities: { toolcall: true, reasoning: true, attachment: true, input: { image: true, video: false, audio: false } },
          },
        },
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        source: 'config',
        env: ['ANTHROPIC_API_KEY'],
        apiKey: 'sk-ant-test-12345',
        options: { baseURL: 'https://api.anthropic.com' },
        models: {},
      },
    ],
    default: { opencode: 'opencode/ctx-1m' },
  }
}

describe('T5 — redactProvidersResponse', () => {
  it('owner caller receives the raw payload unchanged', () => {
    const payload = enginePayload()
    const out = redactProvidersResponse(payload, true)
    assert.equal(out, payload, 'owner path returns the same reference (no copy)')
    assert.equal(out.providers[0].key, RAW_KEY)
    const headers = (out.providers[0].options as Record<string, unknown>).headers as Record<string, unknown>
    assert.equal(headers.Authorization, `Bearer ${RAW_KEY}`)
  })

  it('non-owner caller: key === "[redacted]" and hasKey === true', () => {
    const out = redactProvidersResponse(enginePayload(), false)
    const opencode = out.providers[0] as Record<string, unknown>
    assert.equal(opencode.key, REDACTED)
    assert.equal(opencode.hasKey, true)
  })

  it('non-owner caller: apiKey and authorization fields redacted', () => {
    const out = redactProvidersResponse(enginePayload(), false)
    const anthropic = out.providers[1] as Record<string, unknown>
    assert.equal(anthropic.apiKey, REDACTED)
    assert.equal(anthropic.hasKey, true)
  })

  it('non-owner caller: options.headers.Authorization redacted by name', () => {
    const out = redactProvidersResponse(enginePayload(), false)
    const headers = (out.providers[0] as Record<string, unknown>).options as Record<string, unknown>
    const hdrs = headers.headers as Record<string, unknown>
    assert.equal(hdrs.Authorization, REDACTED)
  })

  it('non-owner caller: secret-shaped header values redacted (xai- prefix)', () => {
    const out = redactProvidersResponse(enginePayload(), false)
    const headers = (out.providers[0] as Record<string, unknown>).options as Record<string, unknown>
    const hdrs = headers.headers as Record<string, unknown>
    assert.equal(hdrs['X-Custom'], REDACTED, 'xai- prefix must be redacted')
    assert.equal(hdrs['X-Trace'], 'trace-id-123', 'non-secret header value must survive')
  })

  it('non-owner caller: model.capabilities survive (redaction is secret-only)', () => {
    const out = redactProvidersResponse(enginePayload(), false)
    const models = (out.providers[0] as Record<string, unknown>).models as Record<string, Record<string, unknown>>
    const caps = models['opencode/ctx-1m'].capabilities as Record<string, unknown>
    assert.equal(caps.toolcall, true)
    assert.equal(caps.reasoning, true)
  })

  it('non-owner caller: default map survives', () => {
    const out = redactProvidersResponse(enginePayload(), false)
    assert.equal(out.default.opencode, 'opencode/ctx-1m')
  })

  it('non-owner caller: provider with no key has no hasKey flag', () => {
    const payload = {
      providers: [{ id: 'ollama', name: 'Ollama', source: 'env', env: [], options: {}, models: {} }],
      default: {},
    }
    const out = redactProvidersResponse(payload, false)
    assert.equal((out.providers[0] as Record<string, unknown>).hasKey, undefined)
  })

  it('does not mutate the input payload (provider objects are copied)', () => {
    const payload = enginePayload()
    redactProvidersResponse(payload, false)
    // Original still has the raw key.
    assert.equal(payload.providers[0].key, RAW_KEY, 'input must not be mutated')
  })

  it('handles missing providers array gracefully', () => {
    const out = redactProvidersResponse({ default: {} } as never, false)
    assert.deepEqual(out, { default: {} })
  })
})

describe('T5 — redactErrorBody', () => {
  it('owner receives the raw error body', () => {
    const body = { error: `Bearer ${RAW_KEY} is invalid`, key: RAW_KEY }
    const out = redactErrorBody(body, true)
    assert.equal(out, body)
  })

  it('non-owner: secret-shaped string values redacted', () => {
    const body = { error: `Bearer ${RAW_KEY} is invalid`, detail: 'sk-test leaked', safe: 'plain text' }
    const out = redactErrorBody(body, false) as Record<string, unknown>
    assert.equal(out.error, REDACTED)
    assert.equal(out.detail, REDACTED)
    assert.equal(out.safe, 'plain text')
  })

  it('non-owner: secret-named fields redacted by name', () => {
    const body = { key: RAW_KEY, apiKey: 'sk-ant-xyz', authorization: 'Basic dXNlcjpwYXNz', other: 'keep' }
    const out = redactErrorBody(body, false) as Record<string, unknown>
    assert.equal(out.key, REDACTED)
    assert.equal(out.apiKey, REDACTED)
    assert.equal(out.authorization, REDACTED)
    assert.equal(out.other, 'keep')
  })

  it('non-owner: nested objects are walked', () => {
    const body = { nested: { Authorization: `Bearer ${RAW_KEY}`, safe: 'ok' } }
    const out = redactErrorBody(body, false) as Record<string, Record<string, unknown>>
    assert.equal(out.nested.Authorization, REDACTED)
    assert.equal(out.nested.safe, 'ok')
  })

  it('non-owner: a bare secret string is redacted', () => {
    const out = redactErrorBody(`Bearer ${RAW_KEY}`, false)
    assert.equal(out, REDACTED)
  })
})
