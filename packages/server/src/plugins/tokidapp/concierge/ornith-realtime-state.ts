import type { LocalSTTConnection } from "./local-stt"
import type { LocalTtsRouter } from "./local-tts-router"
import type { RealtimeVoiceId } from "./realtime-voices"
import { SentenceBuffer } from "./speech-sentence-buffer"
import type { SpeechLang } from "./voice-translate"
import { onVoiceSessionEnd } from "./voice-session-end"
import type { VoiceSessionEndReason } from "./voice-session-end"
import WebSocket from "ws"
import type { WhisperSTTConnection } from "./whisper-stt"

/** Tracks one active session per user — prevents two sessions for the same
 *  user across the voice WS and tokidapp WS (e.g. voice_abc + tokidapp_abc).
 *  When a new session starts for a user, any existing session is ended first. */
const activeUserSessions = new Map<string, string>() // userId → sessionId

// ── Latency Monitoring ────────────────────────────────────────

/** Latency metrics for a single Ornith session. */
export interface OrnithLatencyMetrics {
  /** Time to establish WebSocket connection (ms). */
  connectionMs: number
  /** Time to first audio chunk after sending a message (ms). */
  firstAudioMs: number
  /** Total round-trip time for the last request (ms). */
  responseMs: number
  /** Timestamp of the last measurement. */
  lastMeasuredAt: number
}

/** Default latency metrics (all zeros). */
const DEFAULT_LATENCY: OrnithLatencyMetrics = {
  connectionMs: 0,
  firstAudioMs: 0,
  responseMs: 0,
  lastMeasuredAt: 0,
}

/** Tracks latency across all active sessions. */
const sessionLatency = new Map<string, OrnithLatencyMetrics>()

/** Get current latency metrics for a session. */
export function getOrnithLatency(sessionId: string): OrnithLatencyMetrics {
  return sessionLatency.get(sessionId) ?? { ...DEFAULT_LATENCY }
}

/** Update a specific latency metric for a session. */
export function setLatencyMetric(
  sessionId: string,
  key: keyof OrnithLatencyMetrics,
  value: number,
): void {
  const current = sessionLatency.get(sessionId) ?? { ...DEFAULT_LATENCY }
  current[key] = value
  current.lastMeasuredAt = Date.now()
  sessionLatency.set(sessionId, current)
  console.log(`[ornith-latency] ${key}: ${value}ms (session: ${sessionId})`)
}

/** Clear latency metrics for a session. */
function clearLatency(sessionId: string): void {
  sessionLatency.delete(sessionId)
}

export interface OrnithSession {
  ws: WebSocket
  sessionId: string
  connected: boolean
  outputVoice: RealtimeVoiceId
  /** Piper profile / model id requested by client. */
  piperVoiceId: string
  locale: "en" | "id" | "auto"
  interpret: boolean
  lastUserLang: SpeechLang
  audioBytes: number
  pendingChunks: string[]
  onReady?: () => void
  /** Track whether a response is currently in progress to avoid race conditions */
  responseInProgress: boolean
  /** Queue of response.create requests to send after current response completes */
  pendingResponseQueue: Array<() => void>
  /** Collected user+assistant transcript lines for post-session wiki update */
  transcript: string[]
  /** Send a message to the frontend client WebSocket (not the Ornith WS).
   *  Used for tool_result, clickflow prompts, and other client-destined messages. */
  sendToClient?: (msg: string) => void
  /** Local TTS (no OpenAI): VoxCPM2 when a voxcpm-* voice is chosen, with Piper as the fallback; Piper otherwise. */
  tts?: LocalTtsRouter
  /** Sidecar voice id when this session speaks with VoxCPM2. */
  voxVoice?: string
  /** VoxCPM2 only: batches the LLM's token deltas into sentences (one sidecar request per sentence, not per token). */
  speechBuffer?: SentenceBuffer
  /** Local STT: whisper.cpp or faster-whisper (no OpenAI). */
  stt?: LocalSTTConnection | WhisperSTTConnection
  /** Held on the session so teardown, which only has a sessionId, can attribute. */
  chatSessionId?: string
  userId?: string
  /** TokiDAPPAgentSession row opened at connect, closed at teardown. */
  agentSessionId?: string
  connectedAt: number
}

export const sessions = new Map<string, OrnithSession>()

/** TokiDAPP chat sessions that already received the opening voice greeting. */
const voiceGreetingPlayedForChatSession = new Set<string>()

// ── Tool Definitions (registered with Ornith Realtime) ──────

function generateSessionId(): string {
  return `ornith_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`
}

export function cleanupSession(
  sessionId: string,
  reason: VoiceSessionEndReason = "complete",
): void {
  const session = sessions.get(sessionId)
  if (session) {
    onVoiceSessionEnd({
      sessionId,
      engine: "ornith",
      transcript: session.transcript,
      chatSessionId: session.chatSessionId,
      userId: session.userId,
      agentSessionId: session.agentSessionId,
      durationMs: Date.now() - session.connectedAt,
      reason,
    })
    try {
      session.tts?.close()
    } catch {
      /* ignore */
    }
    try {
      session.stt?.close()
    } catch {
      /* ignore */
    }
    try {
      session.ws.close()
    } catch {
      /* ignore */
    }
    sessions.delete(sessionId)

    // Clean up active user sessions
    for (const [userId, sid] of activeUserSessions.entries()) {
      if (sid === sessionId) {
        activeUserSessions.delete(userId)
        break
      }
    }
  }
  clearLatency(sessionId)
}

export function removeOrnithSession(
  sessionId: string,
  reason: VoiceSessionEndReason = "complete",
): void {
  cleanupSession(sessionId, reason)
}

// ── WebSocket Connection ────────────────────────────────────
