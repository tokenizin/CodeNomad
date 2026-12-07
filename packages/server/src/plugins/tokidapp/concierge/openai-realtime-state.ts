import type { RealtimeVoiceId } from "./realtime-voices"
import WebSocket from "ws"

/** Tracks one active session per user — prevents two sessions for the same
 *  user across the voice WS and tokidapp WS (e.g. voice_abc + tokidapp_abc).
 *  When a new session starts for a user, any existing session is ended first. */
export const activeUserSessions = new Map<string, string>() // userId → sessionId

export interface RealtimeSession {
  ws: WebSocket
  sessionId: string
  connected: boolean
  outputVoice: RealtimeVoiceId
  toolCallbacks: Map<string, (args: string) => Promise<string>>
  audioBytes: number
  pendingChunks: string[]
  onReady?: () => void
  /** Track whether a response is currently in progress to avoid race conditions */
  responseInProgress: boolean
  /** Queue of response.create requests to send after current response completes */
  pendingResponseQueue: Array<() => void>
  /** Collected user+assistant transcript lines for post-session wiki update */
  transcript: string[]
  /** Send a message to the frontend client WebSocket (not the OpenAI WS).
   *  Used for tool_result, clickflow prompts, and other client-destined messages. */
  sendToClient?: (msg: string) => void
  /** Epoch ms of the last audio, transcript or tool activity — drives the heartbeat. */
  lastActivityAt: number
  /** Tool currently executing, if any — makes the heartbeat a progress update. */
  activeToolName?: string
  /** Silence-heartbeat interval handle. */
  heartbeatTimer?: ReturnType<typeof setInterval>
  /** Consecutive heartbeats emitted with no work in flight, to avoid nagging. */
  idleHeartbeats: number
  /** StarWorld chat session this voice call belongs to. Held on the session —
   *  not just taken as a create-time argument — because teardown happens in
   *  endVoiceSession(), which only has the sessionId to work from. */
  chatSessionId?: string
  userId?: string
  /** TokiDAPPAgentSession row opened at connect, closed at teardown. */
  agentSessionId?: string
  /** Epoch ms at connect, for the session's billable wall-clock duration. */
  connectedAt: number
}

export const sessions = new Map<string, RealtimeSession>()

// ── Voice approval policy ──────────────────────────────────────────────
//
// DAG nodes that mutate the repo, the chain, or a deployment. A voice session
// has no approval surface, so these are refused rather than silently approved.
// Set VOICE_ALLOW_DESTRUCTIVE=true to restore the previous auto-approve.

const DESTRUCTIVE_VOICE_NODE_TOOLS: ReadonlySet<string> = new Set([
  "commit_push",
  "git_commit_push",
  "trigger_deploy",
  "rollback_deploy",
  "deploy_contract",
  "verify_contract",
  "generate_feature",
  "spawn_agent",
  "write_to_wiki",
])

export const VOICE_ALLOW_DESTRUCTIVE = process.env.VOICE_ALLOW_DESTRUCTIVE?.trim() === "true"

export function isDestructiveVoiceNode(toolName: string | undefined | null): boolean {
  if (VOICE_ALLOW_DESTRUCTIVE) return false
  if (!toolName) return false
  return DESTRUCTIVE_VOICE_NODE_TOOLS.has(toolName.trim())
}

// ── Silence heartbeat ──────────────────────────────────────────────────
//
// Keeps the session feeling alive: after a stretch of silence the assistant
// gives a short macro-level update — progress if a tool is running, otherwise a
// brief check-in. Idle check-ins are capped so it does not nag a user who is
// simply thinking.

/** TokiDAPP chat sessions that already received the opening voice greeting. */
export const voiceGreetingPlayedForChatSession = new Set<string>()

// ── Tool Definitions (registered with OpenAI Realtime) ──────
