import { REALTIME_MODEL } from "./openai-realtime-config"
import { activeUserSessions, sessions } from "./openai-realtime-state"
import type { RealtimeSession } from "./openai-realtime-state"
import type { RealtimeVoiceId } from "./realtime-voices"
import { onVoiceSessionEnd } from "./voice-session-end"
import type { VoiceSessionEndReason } from "./voice-session-end"
import { getUserIdFromSessionId } from "../../../server/ws-socket-registry"
import { lastRelayAt, recentRelayText, stopHeartbeat } from "./openai-realtime-relay"

export const REALTIME_URL = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(REALTIME_MODEL)}`

/** Simple hash for safety identifier — privacy-preserving, not cryptographic. */
export function hashSafetyId(userId: string): string {
  let hash = 0
  for (let i = 0; i < userId.length; i++) {
    const char = userId.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash
  }
  return Math.abs(hash).toString(36)
}

const MIN_AUDIO_BYTES = 4800 // 100ms @ 24kHz pcm16 mono

export function flushPendingForSession(session: RealtimeSession) {
  if (!session.connected || session.pendingChunks.length === 0) return
  for (const chunk of session.pendingChunks) {
    session.ws.send(
      JSON.stringify({ type: "input_audio_buffer.append", audio: chunk }),
    )
    session.audioBytes += Math.floor(chunk.length * 0.75)
  }
  session.pendingChunks = []
}

// Pre-session audio buffer — chunks may arrive before createRealtimeSession finishes.
const preSessionAudio = new Map<string, string[]>()
const PRE_SESSION_CAP = 256

export function sendAudioChunk(sessionId: string, base64: string): boolean {
  const session = sessions.get(sessionId)
  if (!session) {
    const q = preSessionAudio.get(sessionId) ?? []
    if (q.length < PRE_SESSION_CAP) q.push(base64)
    preSessionAudio.set(sessionId, q)
    return true
  }

  const backlog = preSessionAudio.get(sessionId)
  if (backlog?.length) {
    preSessionAudio.delete(sessionId)
    for (const chunk of backlog) sendAudioChunk(sessionId, chunk)
  }

  if (!session.connected) {
    session.pendingChunks.push(base64)
    return true
  }

  session.audioBytes += Math.floor(base64.length * 0.75)
  session.ws.send(
    JSON.stringify({
      type: "input_audio_buffer.append",
      audio: base64,
    }),
  )
  return true
}

export function extractUserTranscript(parsed: Record<string, unknown>): string {
  if (typeof parsed.transcript === "string" && parsed.transcript.trim()) {
    return parsed.transcript.trim()
  }
  const item = parsed.item as Record<string, unknown> | undefined
  if (item) {
    const inputTx = item.input_audio_transcription as Record<string, unknown> | undefined
    if (typeof inputTx?.transcript === "string" && inputTx.transcript.trim()) {
      return inputTx.transcript.trim()
    }
    const content = item.content
    if (Array.isArray(content)) {
      for (const part of content) {
        const p = part as Record<string, unknown>
        if (typeof p.transcript === "string" && p.transcript.trim()) return p.transcript.trim()
      }
    }
  }
  return ""
}

export function resetInputAudio(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  session.audioBytes = 0
  session.pendingChunks = []
  if (session.connected) {
    session.ws.send(JSON.stringify({ type: "input_audio_buffer.clear" }))
  }
}

export function hasEnoughInputAudio(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false
  const pendingBytes = session.pendingChunks.reduce(
    (sum, c) => sum + Math.floor(c.length * 0.75),
    0,
  )
  return session.audioBytes + pendingBytes >= MIN_AUDIO_BYTES
}

export function commitAudioBuffer(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  if (!session?.connected) return false

  if (session.pendingChunks.length > 0) flushPendingForSession(session)

  if (session.audioBytes < MIN_AUDIO_BYTES) {
    session.ws.send(JSON.stringify({ type: "input_audio_buffer.clear" }))
    session.audioBytes = 0
    return false
  }

  session.ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }))
  // Guard against concurrent responses — queue if one is already in progress
  if (session.responseInProgress) {
    console.log("[openai-realtime] commitAudioBuffer: response in progress, queuing for session:", sessionId)
    session.pendingResponseQueue.push(() => {
      if (session.connected) {
        session.responseInProgress = true
        session.ws.send(JSON.stringify({ type: "response.create" }))
      }
    })
  } else {
    session.responseInProgress = true
    session.ws.send(JSON.stringify({ type: "response.create" }))
  }
  session.audioBytes = 0
  return true
}


export function clearAudioBuffer(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  if (!session?.connected) return false

  session.ws.send(JSON.stringify({ type: "input_audio_buffer.clear" }))
  return true
}

export function startVoiceSession(sessionId: string): boolean {
  if (sessions.has(sessionId)) return true // already connected
  return false // caller should create a new session
}

export function endVoiceSession(
  sessionId: string,
  reason: VoiceSessionEndReason = "complete",
) {
  const session = sessions.get(sessionId)
  if (session) {
    onVoiceSessionEnd({
      sessionId,
      engine: "openai",
      transcript: session.transcript,
      chatSessionId: session.chatSessionId,
      userId: session.userId,
      agentSessionId: session.agentSessionId,
      durationMs: Date.now() - session.connectedAt,
      reason,
    })

    // Remove listeners before closing so the old session's async close handler
    // doesn't accidentally delete a newly-created session with the same ID.
    session.ws.onclose = null
    session.ws.onerror = null
    session.ws.close()
    stopHeartbeat(session)
    sessions.delete(sessionId)
  }
  // Relay bookkeeping is per-session — drop it with the session.
  lastRelayAt.delete(sessionId)
  recentRelayText.delete(sessionId)
  // Clean up per-user tracking — only remove if this was the tracked session
  // for that user, in case it was already replaced by a newer one.
  for (const [userId, trackedId] of activeUserSessions) {
    if (trackedId === sessionId) {
      activeUserSessions.delete(userId)
      break
    }
  }
}

/** Ensure only one Realtime session is active per user.
 *  If another session (with a different prefix) already exists for this user, end it first.
 *  Returns true if the caller should proceed, false if it was already handled. */
export function ensureSingleUserSession(sessionId: string): boolean {
  const userId = getUserIdFromSessionId(sessionId)
  if (!userId) return true // can't determine user, allow

  const existingSessionId = activeUserSessions.get(userId)
  if (existingSessionId && existingSessionId !== sessionId) {
    // Another session exists for this user — end it before creating a new one
    endVoiceSession(existingSessionId, "replace")
  }

  activeUserSessions.set(userId, sessionId)
  return true
}

export function getRealtimeSession(sessionId: string): RealtimeSession | undefined {
  return sessions.get(sessionId)
}

/** Two-step lookup for the active Realtime session.
 *  Step 1: direct sessionId match (same socket — covers ~99% of usage).
 *  Step 2: userId-derived lookup via activeUserSessions (cross-socket fallback). */
export function getRealtimeSessionForUser(sessionId: string): RealtimeSession | undefined {
  const direct = sessions.get(sessionId)
  if (direct?.connected) return direct

  const userId = getUserIdFromSessionId(sessionId)
  if (!userId) return undefined

  const activeSessionId = activeUserSessions.get(userId)
  if (!activeSessionId || activeSessionId === sessionId) return undefined

  const fallback = sessions.get(activeSessionId)
  return fallback?.connected ? fallback : undefined
}

/** Cancel the current in-progress Realtime response for a session.
 *  Safe to call repeatedly — no-op if nothing is in progress. */
export function cancelRealtimeResponse(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session?.connected || !session.responseInProgress) return
  session.ws.send(JSON.stringify({ type: "response.cancel" }))
  session.responseInProgress = false
  const next = session.pendingResponseQueue.shift()
  if (next) next()
}

export function getRealtimeSessionVoice(sessionId: string): RealtimeVoiceId | undefined {
  return sessions.get(sessionId)?.outputVoice
}
