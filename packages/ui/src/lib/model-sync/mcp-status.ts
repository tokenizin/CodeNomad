import type { RawMcpStatus } from "../../types/instance"

/**
 * A single MCP server with its connection status normalised into one of three
 * display states. Extracted from `instance-service-status.tsx` so the model
 * picker's agent banner (SCR-2026-12-05-001, T6) and the service status panel
 * share one parser (DRY).
 */
export interface ParsedMcpServer {
  name: string
  status: "running" | "stopped" | "error"
  error?: string
}

/**
 * Parse the raw `/mcp` status payload (a `Record<serverName, { status, error? }>`)
 * into a sorted array of {@link ParsedMcpServer}. Servers without a `status`
 * string are dropped, matching the prior behaviour in
 * `instance-service-status.tsx`.
 */
export function parseMcpStatus(status?: RawMcpStatus | null): ParsedMcpServer[] {
  if (!status || typeof status !== "object") return []
  const result: ParsedMcpServer[] = []
  for (const [name, value] of Object.entries(status)) {
    if (!value || typeof value !== "object") continue
    const rawStatus = (value as { status?: string }).status
    if (!rawStatus) continue
    let mapped: ParsedMcpServer["status"]
    if (rawStatus === "connected") mapped = "running"
    else if (rawStatus === "failed") mapped = "error"
    else mapped = "stopped"
    const rawError = (value as { error?: unknown }).error
    result.push({
      name,
      status: mapped,
      error: typeof rawError === "string" ? rawError : undefined,
    })
  }
  return result
}

/** Connected (running) servers, stable order. */
export function connectedMcpServers(servers: readonly ParsedMcpServer[]): ParsedMcpServer[] {
  return servers.filter((s) => s.status === "running")
}

/** Failed servers, stable order. */
export function failedMcpServers(servers: readonly ParsedMcpServer[]): ParsedMcpServer[] {
  return servers.filter((s) => s.status === "error")
}
