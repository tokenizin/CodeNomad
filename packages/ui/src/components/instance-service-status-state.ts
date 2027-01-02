import type { InstanceMetadata } from "../types/instance"

export type ServiceSection = "lsp" | "mcp" | "plugins"
export type ServiceRenderState = "loading" | "populated" | "no-workspace"

/**
 * The three states a service section can be in:
 * - "loading"        — a metadata fetch is in flight, or the section hasn't
 *                      fetched yet (a client exists but nothing recorded).
 * - "no-workspace"   — the instance has no engine client, so the section can
 *                      never populate. Terminal; not "loading".
 * - "populated"      — a result exists, whether it holds items or not. The
 *                      caller decides between the items list and the empty
 *                      message from the section's own data.
 *
 * Extracted as a pure function so the loading vs. no-workspace decision is
 * unit-testable without rendering the Solid component (AC-4).
 */
export function resolveServiceStatus(
  args: {
    isLoading: boolean
    metadata: InstanceMetadata | undefined
  },
): ServiceRenderState {
  // "no workspace" must win over "loading": once the client is absent the
  // section can never populate, so it must not keep spinning on "Loading…".
  if (args.metadata?.clientMissing) return "no-workspace"
  if (args.isLoading) return "loading"
  return "populated"
}

/** The i18n message key for a service section in a given render state. */
export function serviceStatusMessageKey(
  section: ServiceSection,
  state: ServiceRenderState,
): string {
  const prefix = `instanceServiceStatus.${section}`
  if (state === "loading") return `${prefix}.loading`
  if (state === "no-workspace") return `${prefix}.noWorkspace`
  return `${prefix}.empty`
}
