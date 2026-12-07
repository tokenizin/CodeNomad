import { test } from "node:test"
import assert from "node:assert/strict"

import {
  composeBannerSummary,
  composePluginSummaryPart,
  composeMcpSummaryPart,
  hasFailedMcpServers,
  type TranslateFn,
} from "./agent-banner-summary"
import type { ParsedMcpServer } from "./mcp-status"

// A fake `t` that echoes the key + interpolated params so assertions can
// verify both the key chosen and the values passed through.
const t: TranslateFn = (key, params) => {
  if (!params) return key
  const pairs = Object.entries(params)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(",")
  return `${key}[${pairs}]`
}

test("composePluginSummaryPart: 0 -> none key", () => {
  assert.equal(composePluginSummaryPart(0, t), "modelSelector.agentBanner.summary.plugins.none")
})

test("composePluginSummaryPart: 1 -> one key with count", () => {
  assert.equal(
    composePluginSummaryPart(1, t),
    "modelSelector.agentBanner.summary.plugins.one[count=1]",
  )
})

test("composePluginSummaryPart: 7 -> other key with count", () => {
  assert.equal(
    composePluginSummaryPart(7, t),
    "modelSelector.agentBanner.summary.plugins.other[count=7]",
  )
})

test("composeMcpSummaryPart: total 0 -> none key", () => {
  assert.equal(composeMcpSummaryPart(0, 0, t), "modelSelector.agentBanner.summary.mcp.none")
})

test("composeMcpSummaryPart: 1 connected / 1 total -> one key", () => {
  assert.equal(
    composeMcpSummaryPart(1, 1, t),
    "modelSelector.agentBanner.summary.mcp.connected.one[connected=1,total=1]",
  )
})

test("composeMcpSummaryPart: 9 connected / 13 total -> other key", () => {
  assert.equal(
    composeMcpSummaryPart(9, 13, t),
    "modelSelector.agentBanner.summary.mcp.connected.other[connected=9,total=13]",
  )
})

const servers: ParsedMcpServer[] = [
  { name: "a", status: "running" },
  { name: "b", status: "error", error: "x" },
  { name: "c", status: "running" },
]

test("composeBannerSummary: empty state (0 plugins, 0 MCP) -> empty key with agent", () => {
  assert.equal(
    composeBannerSummary({ agentName: "opencoder", plugins: [], mcpServers: [] }, t),
    "modelSelector.agentBanner.empty[agent=opencoder]",
  )
})

test("composeBannerSummary: plugins + MCP -> template with agent/plugins/mcp", () => {
  const summary = composeBannerSummary(
    { agentName: "opencoder", plugins: ["roster.mjs", "codenomad.ts"], mcpServers: servers },
    t,
  )
  assert.equal(
    summary,
    "modelSelector.agentBanner.summary.template[agent=opencoder,plugins=modelSelector.agentBanner.summary.plugins.other[count=2],mcp=modelSelector.agentBanner.summary.mcp.connected.other[connected=2,total=3]]",
  )
})

test("composeBannerSummary: 0 plugins, MCP present -> template with plugins=none", () => {
  const summary = composeBannerSummary(
    { agentName: "opencoder", plugins: [], mcpServers: servers },
    t,
  )
  assert.ok(summary.includes("plugins=modelSelector.agentBanner.summary.plugins.none"), summary)
})

test("composeBannerSummary: plugins present, 0 MCP -> template with mcp=none", () => {
  const summary = composeBannerSummary(
    { agentName: "opencoder", plugins: ["roster.mjs"], mcpServers: [] },
    t,
  )
  assert.ok(summary.includes("mcp=modelSelector.agentBanner.summary.mcp.none"), summary)
  assert.ok(summary.includes("plugins=modelSelector.agentBanner.summary.plugins.one[count=1]"), summary)
})

test("hasFailedMcpServers: true when at least one error status", () => {
  assert.equal(hasFailedMcpServers(servers), true)
  assert.equal(hasFailedMcpServers([{ name: "a", status: "running" }]), false)
  assert.equal(hasFailedMcpServers([]), false)
})
