import type { ParsedMcpServer, } from "./mcp-status"
import { connectedMcpServers, failedMcpServers } from "./mcp-status"

/**
 * Translation function shape — matches the `t` returned by `useI18n()` in
 * `packages/ui/src/lib/i18n/index.tsx`. Kept as a type alias so the pure
 * composition helpers below are testable without a SolidJS context.
 */
export type TranslateFn = (key: string, params?: Record<string, unknown>) => string

/** Inputs to the collapsed banner summary line. */
export interface BannerSummaryInput {
  agentName: string
  plugins: readonly string[]
  mcpServers: readonly ParsedMcpServer[]
}

/**
 * Compose the plugin count part of the collapsed summary, with manual
 * pluralisation per AGENTS.md (`.one` / `.other`).
 */
export function composePluginSummaryPart(pluginCount: number, t: TranslateFn): string {
  if (pluginCount === 0) return t("modelSelector.agentBanner.summary.plugins.none")
  const pluralKey =
    pluginCount === 1
      ? "modelSelector.agentBanner.summary.plugins.one"
      : "modelSelector.agentBanner.summary.plugins.other"
  return t(pluralKey, { count: pluginCount })
}

/**
 * Compose the MCP connected/total part of the collapsed summary, with manual
 * pluralisation. `total === 0` short-circuits to the "no MCP servers" key.
 */
export function composeMcpSummaryPart(connected: number, total: number, t: TranslateFn): string {
  if (total === 0) return t("modelSelector.agentBanner.summary.mcp.none")
  const pluralKey =
    connected === 1
      ? "modelSelector.agentBanner.summary.mcp.connected.one"
      : "modelSelector.agentBanner.summary.mcp.connected.other"
  return t(pluralKey, { connected, total })
}

/**
 * Compose the full collapsed banner summary line.
 *
 * Empty state (0 plugins AND 0 MCP servers) renders the dedicated
 * `modelSelector.agentBanner.empty` sentence once — no template join.
 * Otherwise the summary is built from `summary.template` interpolated with
 * `{agent}`, `{plugins}` (plugin part), and `{mcp}` (MCP part).
 */
export function composeBannerSummary(input: BannerSummaryInput, t: TranslateFn): string {
  const { agentName, plugins, mcpServers } = input
  if (plugins.length === 0 && mcpServers.length === 0) {
    return t("modelSelector.agentBanner.empty", { agent: agentName })
  }
  const pluginPart = composePluginSummaryPart(plugins.length, t)
  const connected = connectedMcpServers(mcpServers).length
  const mcpPart = composeMcpSummaryPart(connected, mcpServers.length, t)
  return t("modelSelector.agentBanner.summary.template", {
    agent: agentName,
    plugins: pluginPart,
    mcp: mcpPart,
  })
}

/** Whether the expanded panel should show the SCR-002 failure annotation. */
export function hasFailedMcpServers(mcpServers: readonly ParsedMcpServer[]): boolean {
  return failedMcpServers(mcpServers).length > 0
}
