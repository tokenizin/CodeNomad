import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildOpencodeConfigContent, mergeOpencodeConfigLayers } from "./opencode-plugin"

describe("buildOpencodeConfigContent", () => {
  it("creates config content with the CodeNomad plugin", () => {
    const content = buildOpencodeConfigContent(undefined, "file:///plugin.tgz")

    assert.deepEqual(JSON.parse(content), {
      "$schema": "https://opencode.ai/config.json",
      plugin: ["file:///plugin.tgz"],
    })
  })

  it("merges with existing JSONC content", () => {
    const content = buildOpencodeConfigContent(
      `{
        // user plugin
        "plugin": ["npm:user-plugin",],
        "model": "test-model",
      }`,
      "file:///plugin.tgz",
    )

    assert.deepEqual(JSON.parse(content), {
      "$schema": "https://opencode.ai/config.json",
      plugin: ["npm:user-plugin", "file:///plugin.tgz"],
      model: "test-model",
    })
  })

  it("does not duplicate the CodeNomad plugin", () => {
    const content = buildOpencodeConfigContent('{"plugin":["file:///plugin.tgz"]}', "file:///plugin.tgz")

    assert.deepEqual(JSON.parse(content).plugin, ["file:///plugin.tgz"])
  })
})

describe("mergeOpencodeConfigLayers", () => {
  it("deep-merges mcp enabled flags from the tunnel profile", () => {
    const merged = mergeOpencodeConfigLayers(
      JSON.stringify({
        mcp: {
          "redis-server": { enabled: true },
        },
        lsp: true,
      }),
      JSON.stringify({
        mcp: {
          "redis-server": { enabled: false },
        },
        lsp: false,
      }),
    )

    const parsed = JSON.parse(merged ?? "{}") as { lsp?: boolean; mcp?: Record<string, { enabled?: boolean }> }
    assert.equal(parsed.lsp, false)
    assert.equal(parsed.mcp?.["redis-server"]?.enabled, false)
  })
})

// ─── AC-9 plugin regression ────────────────────────────────────────────────
// SCR-2026-12-05-001 §4.6: prior records (TASK-2026-12-02-009 / BLOCKER.md /
// DISCUSSION-001) claimed OPENCODE_CONFIG_CONTENT *replaces* plugin[] with
// only codenomad.ts. Current buildOpencodeConfigContent MERGES + APPENDS
// (opencode-plugin.ts:77-92): the effective plugin[] retains all parent
// plugins and appends codenomad.ts. These tests lock that behavior so the
// stale claim cannot silently re-green.
describe("buildOpencodeConfigContent — AC-9 plugin regression (merge+append, no replacement)", () => {
  // Realistic parent config mirroring ~/starworld/opencode.json plugin[] shape:
  // 7 plugins incl. roster.mjs (last) + NomadWorks, plus $schema/lsp/mcp keys
  // that must survive the merge.
  const PARENT_CONFIG = JSON.stringify({
    "$schema": "https://opencode.ai/config.json",
    lsp: { enabled: true },
    mcp: { "redis-server": { enabled: true } },
    plugin: [
      "file:///Users/starworld/.opencode/plugins/roster.mjs",
      "npm:@nomadworks/codenomad-opencode-plugin",
      "file:///Users/starworld/.opencode/plugins/some-other.mjs",
    ],
  })
  const CODENOMAD_PLUGIN = "file:///Users/starworld/.opencode/plugins/codenomad.ts"

  it("retains ALL parent plugins and appends codenomad.ts (no replacement)", () => {
    const content = buildOpencodeConfigContent(PARENT_CONFIG, CODENOMAD_PLUGIN)
    const parsed = JSON.parse(content) as {
      "$schema": string
      lsp: unknown
      mcp: unknown
      plugin: string[]
    }

    // The 3 parent plugins are retained in order, codenomad.ts appended last.
    assert.equal(parsed.plugin.length, 4)
    assert.deepEqual(parsed.plugin, [
      "file:///Users/starworld/.opencode/plugins/roster.mjs",
      "npm:@nomadworks/codenomad-opencode-plugin",
      "file:///Users/starworld/.opencode/plugins/some-other.mjs",
      CODENOMAD_PLUGIN,
    ])
    // Non-plugin keys survive the merge (no truncation to only plugin[]).
    assert.equal(parsed["$schema"], "https://opencode.ai/config.json")
    assert.ok(parsed.lsp, "lsp key must survive the merge")
    assert.ok(parsed.mcp, "mcp key must survive the merge")
  })

  it("does not duplicate codenomad.ts when already present in parent plugin[]", () => {
    const configWithCodenomad = JSON.stringify({
      plugin: [
        "file:///Users/starworld/.opencode/plugins/roster.mjs",
        CODENOMAD_PLUGIN,
      ],
    })
    const content = buildOpencodeConfigContent(configWithCodenomad, CODENOMAD_PLUGIN)
    const parsed = JSON.parse(content) as { plugin: string[] }

    assert.equal(parsed.plugin.length, 2)
    assert.deepEqual(parsed.plugin, [
      "file:///Users/starworld/.opencode/plugins/roster.mjs",
      CODENOMAD_PLUGIN,
    ])
  })

  it("produces a single-entry plugin[] when existing content is empty", () => {
    const content = buildOpencodeConfigContent(undefined, CODENOMAD_PLUGIN)
    const parsed = JSON.parse(content) as { plugin: string[] }

    assert.deepEqual(parsed.plugin, [CODENOMAD_PLUGIN])
  })

  it("handles a parent config whose plugin field is a single string (not an array)", () => {
    const content = buildOpencodeConfigContent(
      JSON.stringify({ plugin: "file:///Users/starworld/.opencode/plugins/roster.mjs" }),
      CODENOMAD_PLUGIN,
    )
    const parsed = JSON.parse(content) as { plugin: string[] }

    assert.deepEqual(parsed.plugin, [
      "file:///Users/starworld/.opencode/plugins/roster.mjs",
      CODENOMAD_PLUGIN,
    ])
  })

  it("tunnel-profile merge path: mergeOpencodeConfigLayers + buildOpencodeConfigContent retains parent plugins + codenomad.ts", () => {
    // Simulate the full tunnel-profile merge: the tunnel profile (no plugins)
    // is merged with the parent config (parent plugins), then buildOpencodeConfigContent
    // appends codenomad.ts. The effective plugin[] must retain all parent plugins
    // + codenomad.ts, and tunnel mcp flags must survive.
    const tunnelProfile = JSON.stringify({
      mcp: { "redis-server": { enabled: false } },
      lsp: false,
    })
    const parentWithPlugins = JSON.stringify({
      lsp: true,
      mcp: { "redis-server": { enabled: true } },
      plugin: [
        "file:///Users/starworld/.opencode/plugins/roster.mjs",
        "npm:@nomadworks/codenomad-opencode-plugin",
      ],
    })

    const merged = mergeOpencodeConfigLayers(tunnelProfile, parentWithPlugins)
    assert.ok(merged, "mergeOpencodeConfigLayers must produce content")

    const content = buildOpencodeConfigContent(merged, CODENOMAD_PLUGIN)
    const parsed = JSON.parse(content) as {
      lsp: boolean
      mcp: Record<string, { enabled?: boolean }>
      plugin: string[]
    }

    // Tunnel-profile mcp/lsp flags survive the merge (deep-merge, last wins).
    assert.equal(parsed.lsp, true, "parent lsp wins over tunnel lsp")
    assert.equal(parsed.mcp?.["redis-server"]?.enabled, true, "parent mcp wins over tunnel mcp")
    // Parent plugins retained + codenomad.ts appended.
    assert.equal(parsed.plugin.length, 3)
    assert.deepEqual(parsed.plugin, [
      "file:///Users/starworld/.opencode/plugins/roster.mjs",
      "npm:@nomadworks/codenomad-opencode-plugin",
      CODENOMAD_PLUGIN,
    ])
  })
})
