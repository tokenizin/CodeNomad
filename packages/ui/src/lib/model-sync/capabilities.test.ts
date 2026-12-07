import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import type { ModelCapabilities } from '../../types/session'
import {
  cacheCapabilitiesFromRecord,
  engineCapabilitiesFromSdk,
  mergeCapabilities,
} from './capabilities'

const FULL_ENGINE: ModelCapabilities = {
  tools: true,
  image: false,
  video: false,
  reasoning: true,
  audio: false,
  cloud: false,
}

describe('mergeCapabilities (T1 — TECH_NOTES §1.2 merge rule)', () => {
  it('I-1: engine-only is preserved when cache is absent', () => {
    const merged = mergeCapabilities(FULL_ENGINE, undefined)
    assert.deepEqual(merged, FULL_ENGINE)
  })

  it('I-1: engine-only is preserved when cache is empty/has no known flags', () => {
    const merged = mergeCapabilities(FULL_ENGINE, cacheCapabilitiesFromRecord({ weirdflag: true }))
    assert.deepEqual(merged, FULL_ENGINE)
  })

  it('cache-only (engine silent) yields the cache flags', () => {
    const merged = mergeCapabilities(undefined, { tools: true, cloud: true })
    assert.equal(merged?.tools, true)
    assert.equal(merged?.cloud, true)
    // unspoken flags default to false (§1.3), not undefined
    assert.equal(merged?.reasoning, false)
    assert.equal(merged?.image, false)
  })

  it('I-4: cache never downgrades an engine toolcall:true to false', () => {
    const merged = mergeCapabilities(
      { tools: true, reasoning: true },
      { tools: false, reasoning: false },
    )
    assert.equal(merged?.tools, true, 'engine true must win over cache false')
    assert.equal(merged?.reasoning, true)
  })

  it('I-4: cache never contradicts an engine false either (engine primary)', () => {
    const merged = mergeCapabilities({ tools: false }, { tools: true })
    assert.equal(merged?.tools, false, 'engine false must win over cache true')
  })

  it('I-4: cache refines a flag the engine left unset (cloud)', () => {
    const merged = mergeCapabilities({ tools: true }, { cloud: true })
    assert.equal(merged?.tools, true)
    assert.equal(merged?.cloud, true, 'cache fills the flag engine was silent on')
  })

  it('I-3: both silent on every flag → undefined (the unknown sentinel)', () => {
    assert.equal(mergeCapabilities(undefined, undefined), undefined)
    assert.equal(mergeCapabilities({}, {}), undefined)
  })

  it('I-3: engine explicit false is distinct from undefined', () => {
    const merged = mergeCapabilities({ tools: false })
    assert.notEqual(merged, undefined, 'an explicit false must not collapse to undefined')
    assert.equal(merged?.tools, false)
  })

  it('§1.3: any flag set yields a full object with unspoken flags defaulted to false', () => {
    const merged = mergeCapabilities({ tools: true })
    assert.deepEqual(merged, {
      tools: true,
      image: false,
      video: false,
      reasoning: false,
      audio: false,
      cloud: false,
    })
  })
})

describe('engineCapabilitiesFromSdk', () => {
  it('maps toolcall→tools, reasoning→reasoning, input modalities, attachment fallback', () => {
    const caps = engineCapabilitiesFromSdk({
      toolcall: true,
      reasoning: true,
      attachment: true,
      input: { image: true, video: false, audio: false },
      output: { image: false, video: false, audio: false },
    })
    assert.equal(caps?.tools, true)
    assert.equal(caps?.reasoning, true)
    assert.equal(caps?.image, true)
    assert.equal(caps?.video, false)
    assert.equal(caps?.audio, false)
    assert.equal(caps?.cloud, undefined, 'engine is silent on cloud')
  })

  it('uses input.image over attachment when both present', () => {
    const caps = engineCapabilitiesFromSdk({
      toolcall: false,
      reasoning: false,
      attachment: true,
      input: { image: false, video: false, audio: false },
    })
    assert.equal(caps?.image, false, 'input.image is primary over attachment')
  })

  it('falls back to attachment when input.image is absent', () => {
    const caps = engineCapabilitiesFromSdk({ toolcall: true, attachment: true })
    assert.equal(caps?.image, true)
  })

  it('returns undefined for undefined input', () => {
    assert.equal(engineCapabilitiesFromSdk(undefined), undefined)
  })
})

describe('cacheCapabilitiesFromRecord', () => {
  it('picks only the known flags and ignores unknown keys', () => {
    const picked = cacheCapabilitiesFromRecord({ tools: true, bogus: true, cloud: true })
    assert.deepEqual(picked, { tools: true, cloud: true })
  })

  it('returns undefined when the record is absent', () => {
    assert.equal(cacheCapabilitiesFromRecord(undefined), undefined)
  })

  it('returns undefined when the record has no known flags', () => {
    assert.equal(cacheCapabilitiesFromRecord({ bogus: true }), undefined)
  })
})

describe('T3 wired merge (engine-primary composition used by fetchProviders)', () => {
  // Simulates the exact composition wired in session-api.ts:1106-1123:
  //   mergeCapabilities(engineCapabilitiesFromSdk(model.capabilities),
  //                     cacheCapabilitiesFromRecord(syncEntry?.capabilities))
  it('AC-1: opencode model, engine toolcall:true, no cache entry → capabilities.tools === true', () => {
    const engineCaps = engineCapabilitiesFromSdk({
      toolcall: true,
      reasoning: true,
      attachment: true,
      input: { image: true, video: false, audio: false },
      output: { image: false, video: false, audio: false },
    })
    const merged = mergeCapabilities(engineCaps, cacheCapabilitiesFromRecord(undefined))
    assert.equal(merged?.tools, true)
    assert.ok(merged, 'AC-2: capabilities must not be undefined when engine reports toolcall')
    assert.equal(merged?.reasoning, true)
  })

  it('AC-2: missing cache does not erase engine toolcall/reasoning/attachment', () => {
    const engineCaps = engineCapabilitiesFromSdk({
      toolcall: true,
      reasoning: true,
      attachment: true,
      input: { image: true, video: false, audio: false },
    })
    const merged = mergeCapabilities(engineCaps, cacheCapabilitiesFromRecord(undefined))
    assert.equal(merged?.tools, true)
    assert.equal(merged?.reasoning, true)
    assert.equal(merged?.image, true)
  })

  it('cache presence does not downgrade engine toolcall:true (I-2/I-4)', () => {
    const engineCaps = engineCapabilitiesFromSdk({ toolcall: true, input: { image: false } })
    const merged = mergeCapabilities(
      engineCaps,
      cacheCapabilitiesFromRecord({ tools: false, cloud: true }),
    )
    assert.equal(merged?.tools, true, 'engine toolcall:true survives a cache tools:false')
    assert.equal(merged?.cloud, true, 'cache refines cloud which engine was silent on')
  })
})

describe('AC-5 — strict typing (no `as any` / `as unknown as ModelCapabilities` casts)', () => {
  it('capabilities.ts source contains no `as any` capability escape hatches', () => {
    const raw = readFileSync(new URL('./capabilities.ts', import.meta.url), 'utf-8')
    // Strip comments so documentation that mentions `as any` does not register
    // as a cast — only real TypeScript casts must fail this assertion.
    const code = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\s+\/\/.*$/g, '')
    assert.ok(!/as\s+any/.test(code), '`as any` cast must not appear in capabilities.ts code')
    assert.ok(
      !/as\s+unknown\s+as\s+ModelCapabilities/.test(code),
      '`as unknown as ModelCapabilities` cast must not appear in capabilities.ts code',
    )
  })
})
