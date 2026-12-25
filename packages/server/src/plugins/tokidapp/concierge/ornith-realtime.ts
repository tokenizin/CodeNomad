import { createLocalTtsRouter } from "./local-tts-router"
import type { LocalEngineDeps } from "./local-tts-router"
import { ORNITH_DEFAULT_VOICE, ORNITH_MODEL, ORNITH_USE_WHISPER, mapOrnithVoiceToPiper } from "./ornith-realtime-config"
import { cleanupSession, sessions, setLatencyMetric } from "./ornith-realtime-state"
import type { OrnithSession } from "./ornith-realtime-state"
import { SentenceBuffer } from "./speech-sentence-buffer"
import WebSocket from "ws"
import { createLocalSTTConnection } from "./local-stt"
import { createLocalTTSConnection } from "./local-tts"
import { createVoxCpmTTSConnection, resolveOrnithVoxVoice } from "./voxcpm-tts"
import { createWhisperSTTConnection } from "./whisper-stt"
import { detectSpeechLanguage, planVoiceLocales, translateSpeechText } from "./voice-translate"
import { handleResponseCreate } from "./ornith-realtime-handlers"
import { normalizeRealtimeVoice } from "./realtime-voices"
import { openVoiceAgentSession } from "./voice-session-start"
import { pickPiperVoiceForLocale } from "./piper-voice-catalog"
import { sanitizeAsrText } from "./speech-sanitize"

export { getOrnithLatency, removeOrnithSession } from "./ornith-realtime-state"
export type { OrnithLatencyMetrics } from "./ornith-realtime-state"
export { handleOrnithMessage } from "./ornith-realtime-handlers"

export interface CreateOrnithSessionOptions {
  voiceId?: string
  sendToClient?: (msg: string) => void
  locale?: "en" | "id" | "auto"
  interpret?: boolean
  /** StarWorld chat session — what the conversation's usage is attributed to. */
  chatSessionId?: string
  userId?: string
  /**
   * Local-engine factories (Piper / VoxCPM2 / local STT). Defaults to the real ones;
   * tests inject fakes so they never replace a module with bun's process-wide `mock.module`.
   */
  localEngines?: Partial<LocalEngineDeps>
}

export function createOrnithSession(
  ws: WebSocket,
  sessionId: string,
  voiceIdOrOpts: string | CreateOrnithSessionOptions = ORNITH_DEFAULT_VOICE,
  sendToClient?: (msg: string) => void,
): OrnithSession {
  const connectionStart = Date.now()

  const opts: CreateOrnithSessionOptions =
    typeof voiceIdOrOpts === "string"
      ? { voiceId: voiceIdOrOpts, sendToClient }
      : { ...voiceIdOrOpts, sendToClient: voiceIdOrOpts.sendToClient || sendToClient }

  const voiceId = opts.voiceId || ORNITH_DEFAULT_VOICE
  const locale = opts.locale || "en"
  const interpret = Boolean(opts.interpret)
  const localePlan = planVoiceLocales({ locale, interpret })
  const piper = mapOrnithVoiceToPiper(
    pickPiperVoiceForLocale(voiceId, locale === "auto" ? "en" : locale).id,
  )

  const session: OrnithSession = {
    ws,
    sessionId,
    connected: false,
    outputVoice: normalizeRealtimeVoice(voiceId),
    piperVoiceId: voiceId,
    locale,
    interpret,
    lastUserLang: locale === "id" ? "id" : "en",
    audioBytes: 0,
    pendingChunks: [],
    responseInProgress: false,
    pendingResponseQueue: [],
    transcript: [],
    sendToClient: opts.sendToClient,
    chatSessionId: opts.chatSessionId,
    userId: opts.userId,
    connectedAt: connectionStart,
  }

  // Open the accounting row alongside the session. Fire-and-forget — voice
  // must not wait on, or fail because of, a database write.
  void openVoiceAgentSession({
    chatSessionId: opts.chatSessionId,
    engine: "ornith",
    model: ORNITH_MODEL,
  }).then((agentSessionId) => {
    if (agentSessionId) session.agentSessionId = agentSessionId
  })

  // Local TTS — never OpenAI tts-1. VoxCPM2 (Mac Studio sidecar) when selected, Piper otherwise / as fallback.
  session.voxVoice = resolveOrnithVoxVoice(voiceId)
  if (session.voxVoice) {
    session.speechBuffer = new SentenceBuffer()
    console.log(`[ornith] Local TTS backend: VoxCPM2 (voice ${session.voxVoice}), Piper fallback`)
  }
  session.tts = createLocalTtsRouter(
    {
      voxVoice: session.voxVoice,
      piper: { voice: piper.model, synthesis: piper.synthesis },
      createPiper: opts.localEngines?.createPiper ?? createLocalTTSConnection,
      createVox: opts.localEngines?.createVox ?? createVoxCpmTTSConnection,
    },
    {
      onAudio: (base64Chunk) => {
        try {
          ws.send(JSON.stringify({ type: "response.audio.delta", delta: base64Chunk }))
          session.audioBytes += Math.floor((base64Chunk.length * 3) / 4)
        } catch {
          /* socket closed */
        }
      },
      onError: (err) => {
        console.error("[ornith] Local TTS error:", err.message)
      },
    },
  )

  // Local STT — whisper.cpp preferred, python faster-whisper otherwise
  const onTranscript = (text: string, isFinal: boolean) => {
    if (!isFinal) return
    const sanitized = sanitizeAsrText(text)
    if (!sanitized.trim()) return

    void (async () => {
      const detected = detectSpeechLanguage(sanitized)
      session.lastUserLang =
        session.locale === "auto"
          ? detected
          : session.locale === "id"
            ? "id"
            : "en"

      let forLlm = sanitized
      if (session.interpret && detected !== "en") {
        forLlm = await translateSpeechText(sanitized, detected, "en")
      } else if (session.locale === "id" && !session.interpret) {
        // keep Indonesian for LLM
        forLlm = sanitized
      }

      session.transcript.push(`User: ${forLlm}`)
      try {
        ws.send(
          JSON.stringify({
            type: "conversation.item.created",
            item: {
              id: `item_${Date.now()}`,
              type: "message",
              role: "user",
              content: [{ type: "input_text", text: sanitized }],
            },
          }),
        )
      } catch {
        /* ignore */
      }
      void handleResponseCreate(session, {})
    })()
  }

  const sttOpts = {
    language: (localePlan.sttLanguage === null ? "auto" : localePlan.sttLanguage) as string | undefined,
    model: localePlan.sttModel,
    onTranscript,
    onError: (err: Error) => console.error("[ornith] STT error:", err.message),
    onReady: () => {
      session.connected = true
    },
  }

  if (ORNITH_USE_WHISPER) {
    session.stt = createWhisperSTTConnection(sttOpts)
  } else {
    session.stt = (opts.localEngines?.createStt ?? createLocalSTTConnection)(sttOpts)
  }

  // Mark connected once Piper is warm even if STT is still loading
  setTimeout(() => {
    session.connected = true
  }, 800)

  sessions.set(sessionId, session)

  // Track connection latency
  setLatencyMetric(sessionId, 'connectionMs', Date.now() - connectionStart)

  return session
}

export function getOrnithSession(sessionId: string): OrnithSession | undefined {
  return sessions.get(sessionId)
}

// ── Audio Processing ────────────────────────────────────────

export function getOrnithSessions(): Map<string, OrnithSession> {
  return sessions
}

export function getOrnithSessionCount(): number {
  return sessions.size
}

export function cleanupAllOrnithSessions(): void {
  for (const [sessionId] of sessions) {
    cleanupSession(sessionId)
  }
}
