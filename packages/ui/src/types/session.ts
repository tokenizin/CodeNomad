import type {
  Session as SDKSession,
  Agent as SDKAgent,
  Provider as SDKProvider,
  Model as SDKModel,
  SessionStatus as SDKSessionStatus,
} from "@opencode-ai/sdk/v2"

// Export SDK types for external use
export type { 
  Session as SDKSession,
  Agent as SDKAgent, 
  Provider as SDKProvider,
  Model as SDKModel
} from "@opencode-ai/sdk/v2"

export type SessionStatus = "idle" | "working" | "compacting"

export interface SessionRetryState {
  attempt: number
  message: string
  next: number
}

export function getIdleSinceForStatusTransition(
  previousStatus: SessionStatus | null | undefined,
  nextStatus: SessionStatus,
  previousIdleSince: number | null | undefined,
  now = Date.now(),
): number | null {
  if (nextStatus !== "idle") {
    return null
  }

  if (previousStatus && previousStatus !== "idle") {
    return now
  }

  return previousIdleSince ?? null
}

export function mapSdkSessionStatus(status: SDKSessionStatus | null | undefined): SessionStatus {
  if (!status || status.type === "idle") {
    return "idle"
  }

  // "busy" and "retry" both mean there's active work.
  return "working"
}

export function mapSdkSessionRetry(status: SDKSessionStatus | null | undefined): SessionRetryState | null {
  if (!status || status.type !== "retry") {
    return null
  }

  return {
    attempt: typeof status.attempt === "number" ? status.attempt : 1,
    message: typeof status.message === "string" ? status.message : "",
    next: typeof status.next === "number" ? status.next : Date.now(),
  }
}

// Our client-specific Session interface extending SDK Session
export interface Session
  extends Omit<SDKSession, "projectID" | "directory" | "parentID" | "slug" | "model"> {
  instanceId: string // Client-specific field
  parentId: string | null // Client-specific field (override parentID)
  agent: string // Client-specific field
  model: {
    providerId: string
    modelId: string
  }
  version: string // Include version from SDK Session
  pendingPermission?: boolean // Indicates if session is waiting on user permission
  pendingQuestion?: boolean // Indicates if session is waiting on user input
  status: SessionStatus // Single source of truth for session status
  retry?: SessionRetryState | null // Retry metadata for transient backoff states
  idleSince?: number | null // Timestamp set when work finished but the session has not been viewed yet
  metadata?: Record<string, unknown> // Session metadata persisted by OpenCode
}

// Adapter function to convert SDK Session to client Session
export function createClientSession(
  sdkSession: SDKSession,
  instanceId: string,
  agent: string = "",
  model: { providerId: string; modelId: string } = { providerId: "", modelId: "" },
  status: SessionStatus = "idle",
): Session {
  return {
    ...sdkSession,
    instanceId,
    parentId: sdkSession.parentID || null,
    agent,
    model,
    status,
    idleSince: null,
  }
}

// No type guard needed - we control the API and know the exact types we receive

// Our client-specific Agent interface (simplified version of SDK Agent)
export interface Agent {
  name: string
  description: string
  mode: string
  hidden?: boolean
  model?: {
    providerId: string
    modelId: string
  }
}

/**
 * Matches OpenCode TUI's primary-agent visibility rule: visible iff not a subagent and not hidden.
 */
export function isSelectablePrimaryAgent(agent: Agent): boolean {
  return !agent.hidden && agent.mode !== "subagent"
}

export function getSelectableAgentsForSession(
  agentList: Agent[],
  currentAgentName: string,
  isChildSession: boolean,
): Agent[] {
  if (!isChildSession) {
    return agentList.filter(isSelectablePrimaryAgent)
  }

  const visibleAgents = agentList.filter((agent) => !agent.hidden)
  const currentHiddenAgent = agentList.find((agent) => agent.hidden && agent.name === currentAgentName)

  return currentHiddenAgent && !visibleAgents.some((agent) => agent.name === currentHiddenAgent.name)
    ? [...visibleAgents, currentHiddenAgent]
    : visibleAgents
}

// Our client-specific Provider interface (simplified version of SDK Provider)
export interface Provider {
  id: string
  name: string
  models: Model[]
  defaultModelId?: string
}

// Model capability flags for UI display
export interface ModelCapabilities {
  tools: boolean
  image: boolean
  video: boolean
  reasoning: boolean
  audio: boolean
  cloud: boolean
}

// Model health status from validation
export type ModelStatus = 'available' | 'insufficient_funds' | 'error' | 'testing' | 'unknown'

// Model availability (SCR-2026-12-04-001). Declared once here because the
// server already imports these types, so cache / config / DB / picker share
// one definition. Legacy ModelStatus stays for the Model Status table; the
// availability gate reads `blocking()` only.
export type AvailabilityReason =
  | 'error'
  | 'insufficient_funds'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'out_of_credits'
  | null

export type AvailabilitySource =
  | 'openrouter_key'
  | 'response_429'
  | 'response_402'
  | 'other'
  | null

export interface ModelAvailability {
  status: 'available' | 'unavailable' | 'unknown'
  reason: AvailabilityReason
  availableAt: number | null      // absolute epoch ms; never a duration
  retryAfterMs: number | null     // raw header value, kept for audit/debug
  remainingCredits: number | null
  checkedAt: number               // epoch ms of the probe, not SyncedModel.lastTested
  source: AvailabilitySource
}

// Our client-specific Model interface (simplified version of SDK Model)
export interface Model {
  id: string
  name: string
  providerId: string
  variantKeys?: string[]
  limit?: {
    context?: number
    input?: number
    output?: number
  }
  cost?: {
    input?: number
    output?: number
  }
  capabilities?: ModelCapabilities
  status?: ModelStatus
  lastTested?: number
  /** Epoch ms of the last model test whose reply acknowledged the test prompt. */
  verifiedAt?: number
  /**
   * Reported as installed by the local Ollama server (live `/api/tags`). Such a
   * model is offered in the picker without a passing prompt test: it is free to
   * call and its presence is already proof it exists.
   */
  installedLocally?: boolean
  errorDetails?: string
  availability?: ModelAvailability
}
