import type { CreateVoiceSessionParams, StatusCallback, VoiceSession, VoiceSessionStatus } from "./voice-speech-orchestrator-types"
import { createDeepgramSession, endDeepgramSession } from "./deepgram-realtime"
import type { DeepgramSession } from "./deepgram-realtime"
import type { DeepgramVoiceId } from "./deepgram-speech"
import { LOG_PREFIX } from "./voice-speech-orchestrator-llm"
import type { RealtimeVoiceId } from "./realtime-voices"
import type { default as WebSocket } from "ws"
import { createOrnithSession, removeOrnithSession } from "./ornith-realtime"
import { createRealtimeSession, endVoiceSession as endOpenAISession } from "./openai-realtime"

/**
 * Create a unified VoiceSession backed by the existing OpenAI Realtime path.
 * Thin adapter: maps VoiceSession callbacks to OpenAI's callback API.
 */
export function createOpenAISession(params: CreateVoiceSessionParams): VoiceSession {
  const {
    sessionId,
    userId,
    enrichedInstructions,
    chatSessionId,
    sendToClient,
  } = params

  const statusCallbacks: StatusCallback[] = []
  const commandCallbacks: Array<(cmd: string, conf: number) => void> = []

  // Adapter callbacks — wired to VoiceSession event slots
  let transcriptCb: (text: string, isFinal: boolean) => void = () => {}
  let responseCb: (text: string) => void = () => {}
  let audioCb: (chunk: string) => void = () => {}
  let errorCb: (err: Error) => void = () => {}

  // Notify all registered status listeners
  function emitStatus(status: VoiceSessionStatus) {
    for (const cb of statusCallbacks) cb(status)
  }

  // Delegate to the existing createRealtimeSession factory
  const realtimeSession = createRealtimeSession(
    sessionId,
    /* onAudioDelta */ (base64) => audioCb(base64),
    /* onTextDelta */ (text) => responseCb(text),
    /* onError */ (err) => errorCb(new Error(err)),
    /* onReady */ () => emitStatus("connected"),
    /* onUserTranscript */ (text) => transcriptCb(text, true),
    /* onUserTranscriptDelta */ (text) => transcriptCb(text, false),
    /* onResponseDone */ () => emitStatus("idle"),
    /* outputVoice */ (params.voice as RealtimeVoiceId) || undefined,
    userId,
    enrichedInstructions,
    chatSessionId,
    sendToClient,
  )

  // Emit initial connecting status
  emitStatus("connecting")

  return {
    engine: "openai",
    sessionId,
    connected: realtimeSession.connected,

    sendAudio(_chunk: string) {
      // OpenAI Realtime path handles audio via ws.send in its own module
      // The caller should use openai-realtime.ts's sendAudioChunk() directly
      // This is a thin passthrough — the orchestrator doesn't duplicate WS logic
      console.warn(
        `${LOG_PREFIX} sendAudio on OpenAI session — use openai-realtime.sendAudioChunk() directly`
      )
    },

    speak(_text: string) {
      // OpenAI Realtime generates speech internally via response.create
      console.warn(
        `${LOG_PREFIX} speak() on OpenAI session — use tool calls for speech generation`
      )
    },

    stop() {
      // Cancel in-progress response
      try {
        const { cancelRealtimeResponse } = require("./openai-realtime")
        cancelRealtimeResponse(sessionId)
      } catch {
        // Non-critical
      }
      emitStatus("idle")
    },

    destroy() {
      endOpenAISession(sessionId)
      emitStatus("error") // Final status — session ended
    },

    onTranscript: (text, isFinal) => {
      transcriptCb(text, isFinal)
    },

    onResponse: (text) => {
      responseCb(text)
    },

    onAudio: (chunk) => {
      audioCb(chunk)
    },

    onCommand: (command, confidence) => {
      for (const cb of commandCallbacks) cb(command, confidence)
    },

    onStatus: (cb: StatusCallback) => {
      statusCallbacks.push(cb)
    },

    onError: (err) => {
      errorCb(err)
    },
  }
}

// ── Local Engine Adapter ───────────────────────────────────────────────

/**
 * Create a unified VoiceSession backed by deepgram-realtime.ts.
 * Thin adapter: wraps DeepgramSession in the unified VoiceSession interface.
 */
export async function createDeepgramAdapter(params: CreateVoiceSessionParams): Promise<VoiceSession> {
  const {
    sessionId,
    userId,
    voice,
    enrichedInstructions,
    chatSessionId,
    sendToClient,
  } = params

  const statusCallbacks: StatusCallback[] = []
  const commandCallbacks: Array<(cmd: string, conf: number) => void> = []

  let transcriptCb: (text: string, isFinal: boolean) => void = () => {}
  let responseCb: (text: string) => void = () => {}
  let audioCb: (chunk: string) => void = () => {}
  let errorCb: (err: Error) => void = () => {}

  function emitStatus(status: VoiceSessionStatus) {
    for (const cb of statusCallbacks) cb(status)
  }

  emitStatus("connecting")

  // Delegate to the existing createDeepgramSession factory
  const deepgramSession: DeepgramSession = await createDeepgramSession({
    sessionId,
    onAudioDelta: (base64) => audioCb(base64),
    onTextDelta: (text) => responseCb(text),
    onError: (err) => errorCb(new Error(err)),
    onReady: () => emitStatus("connected"),
    onUserTranscript: (text) => transcriptCb(text, true),
    onResponseDone: () => emitStatus("idle"),
    voice: voice as DeepgramVoiceId | undefined,
    userId,
    enrichedInstructions,
    chatSessionId,
    sendToClient,
  })

  // Cast to access methods added by createDeepgramSession
  const dgSession = deepgramSession as DeepgramSession & {
    sendAudio?: (base64Chunk: string) => void
    sendMessage?: (text: string) => void
    destroy?: () => void
  }

  return {
    engine: "deepgram",
    sessionId,
    connected: deepgramSession.connected,

    sendAudio(chunk: string) {
      if (dgSession.sendAudio) {
        dgSession.sendAudio(chunk)
      } else {
        console.warn(`${LOG_PREFIX} Deepgram session sendAudio not available`)
      }
    },

    speak(text: string) {
      if (dgSession.sendMessage) {
        dgSession.sendMessage(text)
      } else {
        console.warn(`${LOG_PREFIX} Deepgram session sendMessage not available`)
      }
    },

    stop() {
      // Deepgram doesn't have a native stop — TTS will complete naturally
      emitStatus("idle")
    },

    destroy() {
      endDeepgramSession(sessionId)
      emitStatus("error")
    },

    onTranscript: (text, isFinal) => {
      transcriptCb(text, isFinal)
    },

    onResponse: (text) => {
      responseCb(text)
    },

    onAudio: (chunk) => {
      audioCb(chunk)
    },

    onCommand: (command, confidence) => {
      for (const cb of commandCallbacks) cb(command, confidence)
    },

    onStatus: (cb: StatusCallback) => {
      statusCallbacks.push(cb)
    },

    onError: (err) => {
      errorCb(err)
    },
  }
}

// ── Ornith Engine Adapter ──────────────────────────────────────────────

/**
 * Create a unified VoiceSession backed by ornith-realtime.ts.
 * createOrnithSession expects a client WebSocket; when called via the
 * orchestrator alone we use a stub until the voice WS route wires the real socket.
 */
export function createOrnithAdapter(params: CreateVoiceSessionParams): VoiceSession {
  const { sessionId, voice, sendToClient } = params

  const statusCallbacks: StatusCallback[] = []
  let transcriptCb: (text: string, isFinal: boolean) => void = () => {}
  let responseCb: (text: string) => void = () => {}
  let audioCb: (chunk: string) => void = () => {}
  let errorCb: (err: Error) => void = () => {}

  function emitStatus(status: VoiceSessionStatus) {
    for (const cb of statusCallbacks) cb(status)
  }

  emitStatus("connecting")

  const stubWs = {
    send() {},
    close() {},
    readyState: 1,
  } as unknown as WebSocket

  const ornithSession = createOrnithSession(
    stubWs,
    sessionId,
    {
      voiceId: voice || undefined,
      sendToClient,
      locale: params.locale || "en",
      interpret: Boolean(params.interpret),
      chatSessionId: params.chatSessionId,
      userId: params.userId,
      localEngines: params.localEngines,
    },
  )

  emitStatus("connected")

  return {
    engine: "ornith",
    sessionId,
    connected: ornithSession.connected,

    sendAudio(_chunk: string) {
      console.warn(
        `${LOG_PREFIX} sendAudio on Ornith session — wire via voice WS + ornith-realtime`,
      )
    },

    speak(_text: string) {
      console.warn(
        `${LOG_PREFIX} speak() on Ornith session — use ornith-realtime response path`,
      )
    },

    stop() {
      emitStatus("idle")
    },

    destroy() {
      removeOrnithSession(sessionId)
      emitStatus("error")
    },

    onTranscript: (text, isFinal) => {
      transcriptCb(text, isFinal)
    },

    onResponse: (text) => {
      responseCb(text)
    },

    onAudio: (chunk) => {
      audioCb(chunk)
    },

    onCommand: (_command, _confidence) => {},

    onStatus: (cb: StatusCallback) => {
      statusCallbacks.push(cb)
    },

    onError: (err) => {
      errorCb(err)
    },
  }
}

// ── Factory Function ───────────────────────────────────────────────────
