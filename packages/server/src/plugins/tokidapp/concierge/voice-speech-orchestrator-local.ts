import { AudioBuffer } from "./audio-buffer"
import { isMistroSession } from "../../../control/voice"
import type { ChatMessage, CreateVoiceSessionParams, StatusCallback, VoiceSession, VoiceSessionStatus } from "./voice-speech-orchestrator-types"
import { LOCAL_VOICE_NO_CLOUD, LOG_PREFIX, callLLMWithFallback } from "./voice-speech-orchestrator-llm"
import { createLocalSTTConnection } from "./local-stt"
import type { LocalSTTCallbacks, LocalSTTConnection } from "./local-stt"
import { createLocalTTSConnection } from "./local-tts"
import type { LocalTTSCallbacks } from "./local-tts"
import { createLocalTtsRouter } from "./local-tts-router"
import type { LocalTtsRouter } from "./local-tts-router"
import { detectSpeechLanguage, planVoiceLocales, translateSpeechText } from "./voice-translate"
import type { SpeechLang } from "./voice-translate"
import { VOICE_INSTRUCTIONS, isFillerTranscript, sanitizeAsrText, sanitizeSpeechText, stripThinkingContent } from "./speech-sanitize"
import { onVoiceSessionEnd as realOnVoiceSessionEnd } from "./voice-session-end"
import type { VoiceSessionEndReason } from "./voice-session-end"
import { checkHealth as checkWhisperHealth, createWhisperSTTConnection } from "./whisper-stt"
import type { WhisperSTTConnection } from "./whisper-stt"
import { createVoxCpmTTSConnection, pickVoxCpmVoiceForLocale, toSidecarVoiceId } from "./voxcpm-tts"
import { meterVoiceTurn } from "../../../lib/ai-usage"
import { openVoiceAgentSession } from "./voice-session-start"
import { pickPiperVoiceForLocale, resolvePiperModelAndSynthesis } from "./piper-voice-catalog"

/**
 * Create a unified VoiceSession backed by local STT + Piper TTS + Ollama LLM.
 *
 * Pipeline: Browser Audio → whisper.cpp (preferred) or faster-whisper → Ollama
 *           (no cloud) → Piper TTS → Audio back to browser.
 *
 * STT backend: WHISPER_SERVER healthy → whisper-stt; else Python local-stt.
 */
export function createLocalSession(params: CreateVoiceSessionParams): VoiceSession {
  const {
    sessionId,
    voice,
    localTtsVoice,
    enrichedInstructions,
    chatSessionId,
    whisperServerUrl,
    locale = "en",
    interpret = false,
  } = params
  const localEngines = params.localEngines ?? {}
  // Injectable so tests can tear a session down without the wiki/recording writes.
  // The call site keeps the `onVoiceSessionEnd({` shape: voice-engine-parity.test.ts
  // asserts on it that every engine passes the same attribution fields.
  const onVoiceSessionEnd = localEngines.onSessionEnd ?? realOnVoiceSessionEnd

  const voiceKey = localTtsVoice || voice
  const localePlan = planVoiceLocales({ locale, interpret })
  const piperProfile = pickPiperVoiceForLocale(voiceKey, locale === "auto" ? "en" : locale)
  const piperResolved = resolvePiperModelAndSynthesis(piperProfile.id)
  const createdAt = Date.now()

  // Accounting row for this conversation, opened alongside the session.
  // Fire-and-forget: voice must not wait on, or fail because of, a DB write.
  // model stays null: like deepgram, this engine picks its LLM per turn through
  // the shared fallback chain, so no single model is true at connect. (The
  // Piper value in scope here is the TTS voice, not the model being billed.)
  let agentSessionId: string | undefined
  void openVoiceAgentSession({ chatSessionId, engine: "local" }).then((id) => {
    if (id) agentSessionId = id
  })

  // Status management
  let currentStatus: VoiceSessionStatus = "connecting"
  const statusCallbacks: StatusCallback[] = []
  const commandCallbacks: Array<(cmd: string, conf: number) => void> = []

  // Event callback slots — route assigns session.onTranscript = … (setters)
  let transcriptCb: (text: string, isFinal: boolean) => void = () => {}
  let responseCb: (text: string) => void = () => {}
  let audioCb: (chunk: string) => void = () => {}
  let errorCb: (err: Error) => void = () => {}

  function emitStatus(status: VoiceSessionStatus) {
    currentStatus = status
    for (const cb of statusCallbacks) cb(status)
  }

  // Conversation context for LLM
  interface ConversationMessage {
    role: "system" | "user" | "assistant"
    content: string
    timestamp: number
  }
  const conversation: ConversationMessage[] = []
  const transcript: string[] = []
  let responseInProgress = false
  let connected = false
  let lastUserLang: SpeechLang = locale === "id" ? "id" : "en"

  // Build system prompt
  const interpretHint = interpret
    ? "\n\nYou receive English transcripts (possibly translated from Indonesian). Reply in clear English; the system will speak the reply in the user's language."
    : locale === "id"
      ? "\n\nThe user speaks Indonesian. Reply in Bahasa Indonesia."
      : ""
  const systemPrompt = enrichedInstructions
    ? VOICE_INSTRUCTIONS + "\n\n" + enrichedInstructions +
      "\n\n# Voice Behavior\n" +
      "- Keep responses concise and goal-oriented. The user speaks — do not ask them to perform or provide details when the agent can resolve autonomously.\n" +
      "- After each response, add a one-line reasoning summary explaining why you answered that way, then suggest what the user most likely wants next.\n" +
      "- Format:\n" +
      "  <response>...your answer...</response>\n" +
      "  <reasoning>Brief 1-line explanation of why this answer addresses their intent.</reasoning>\n" +
      "  <followup>One concise suggestion for what they might want to do next.</followup>\n" +
      "- Never call any tools during the reasoning or followup sections — those are plain text only.\n"
    : "You are Star World Assistant. Greet the user briefly and ask what they need." +
      "\n\n# Voice Behavior\n" +
      "- Keep responses concise and goal-oriented. The user speaks — do not ask them to perform or provide details when the agent can resolve autonomously.\n" +
      "- After each response, add a one-line reasoning summary explaining why you answered that way, then suggest what the user most likely wants next.\n" +
      "- Format:\n" +
      "  <response>...your answer...</response>\n" +
      "  <reasoning>Brief 1-line explanation of why this answer addresses their intent.</reasoning>\n" +
      "  <followup>One concise suggestion for what they might want to do next.</followup>\n" +
      "- Never call any tools during the reasoning or followup sections — those are plain text only.\n"
  conversation.push({
    role: "system",
    content: systemPrompt,
    timestamp: Date.now(),
  })

  // Audio buffer for incoming chunks
  const audioBuffer = new AudioBuffer({
    label: `local-stt-${sessionId}`,
    minBytes: 4800,
  })

  // ── TTS (Piper, or VoxCPM2 with Piper fallback) ──────────────────
  // A `voxcpm-<voice>` voice id selects the VoxCPM2 sidecar; anything else is Piper exactly as before.
  const voxVoice = toSidecarVoiceId(voiceKey)

  const ttsCallbacks: LocalTTSCallbacks = {
    onAudio: (base64Chunk) => {
      emitStatus("speaking")
      audioCb(base64Chunk)
    },
    onFlushed: () => {
      emitStatus("idle")
    },
    onError: (err) => {
      console.error(`${LOG_PREFIX} Local TTS error:`, err.message)
      errorCb(err)
    },
    onClose: (code) => {
      console.log(`${LOG_PREFIX} Local TTS closed, code:`, code)
    },
  }

  const tts: LocalTtsRouter = createLocalTtsRouter(
    {
      voxVoice,
      piper: { voice: piperResolved.model, synthesis: piperResolved.synthesis },
      createPiper: localEngines.createPiper ?? createLocalTTSConnection,
      createVox: localEngines.createVox ?? createVoxCpmTTSConnection,
    },
    ttsCallbacks,
  )
  if (voxVoice) console.log(`${LOG_PREFIX} Local TTS backend: VoxCPM2 (voice ${voxVoice}), Piper fallback`)

  function speakLocalized(text: string, ttsLang: SpeechLang) {
    // Piper voice/calibration: the speaking voice for Piper sessions, the fallback voice for VoxCPM2 sessions.
    const profile = pickPiperVoiceForLocale(
      voxVoice ? piperProfile.id : voiceKey || piperProfile.id,
      ttsLang,
    )
    const resolved = resolvePiperModelAndSynthesis(profile.id)
    tts.speak(text, {
      piper: { voice: resolved.model, ...resolved.synthesis },
      vox: voxVoice ? { voice: pickVoxCpmVoiceForLocale(voxVoice, ttsLang === "id" ? "id" : "en") } : undefined,
    })
    tts.flush()
  }

  // ── STT (whisper.cpp preferred, Python faster-whisper fallback) ──

  /** Accumulate finals; commit only on silence timeout (avoids re-ASR spam). */
  let pendingUtterance = ""
  let silenceTimer: ReturnType<typeof setTimeout> | null = null
  const SILENCE_TIMEOUT_MS = 4000

  function commitPendingUtterance() {
    const sanitized = sanitizeAsrText(pendingUtterance)
    pendingUtterance = ""
    clearSilenceTimer()
    if (!sanitized.trim()) return
    if (isFillerTranscript(sanitized)) {
      console.log(`${LOG_PREFIX} Ignoring filler transcript:`, sanitized.slice(0, 40))
      return
    }

    console.log(`${LOG_PREFIX} Local STT transcript:`, sanitized.slice(0, 120))

    transcriptCb(sanitized, true)
    transcript.push(`[user] ${sanitized}`)

    if (!responseInProgress) {
      void processLocalMessage(sanitized)
    }
  }

  function clearSilenceTimer() {
    if (silenceTimer !== null) {
      clearTimeout(silenceTimer)
      silenceTimer = null
    }
  }

  function resetSilenceTimer() {
    clearSilenceTimer()
    silenceTimer = setTimeout(() => {
      silenceTimer = null
      if (pendingUtterance.trim()) {
        console.log(`${LOG_PREFIX} Silence timeout (${SILENCE_TIMEOUT_MS}ms), committing pending utterance`)
        commitPendingUtterance()
      }
    }, SILENCE_TIMEOUT_MS)
  }

  const sttCallbacks: LocalSTTCallbacks = {
    onTranscript: (text, isFinal) => {
      const sanitized = sanitizeAsrText(text)
      if (!sanitized.trim()) return
      if (isFinal) {
        // Keep latest final segment until silence ends the turn
        pendingUtterance = sanitized
        transcriptCb(sanitized, false)
        // Reset silence timer on every final segment
        resetSilenceTimer()
      } else {
        transcriptCb(sanitized, false)
        // Partial results also reset the timer
        resetSilenceTimer()
      }
    },
    onUtteranceEnd: () => {
      console.log(`${LOG_PREFIX} Utterance end for local session:`, sessionId)
      // Start/restart silence countdown; commit after 4s of no new speech
      resetSilenceTimer()
    },
    onError: (err) => {
      console.error(`${LOG_PREFIX} Local STT error:`, err.message)
      errorCb(err)
    },
    onClose: (code) => {
      console.log(`${LOG_PREFIX} Local STT closed, code:`, code)
    },
    onReady: () => {
      connected = true
      emitStatus("connected")
    },
  }

  const preferWhisper = process.env.LOCAL_STT_BACKEND?.trim() === "whisper"

  let stt: LocalSTTConnection | WhisperSTTConnection
  let sttBackend: "whisper" | "python" = "python"

  if (preferWhisper) {
    sttBackend = "whisper"
    stt = createWhisperSTTConnection({
      serverUrl: whisperServerUrl,
      language: localePlan.sttLanguage ?? undefined,
      ...sttCallbacks,
    })
    console.log(`${LOG_PREFIX} Local STT backend: whisper.cpp`)
  } else {
    stt = (localEngines.createStt ?? createLocalSTTConnection)({
      language: localePlan.sttLanguage === null ? "auto" : localePlan.sttLanguage,
      model: localePlan.sttModel,
      ...sttCallbacks,
    })
    console.log(
      `${LOG_PREFIX} Local STT backend: python faster-whisper`,
      `lang=${localePlan.sttLanguage ?? "auto"}`,
      `model=${localePlan.sttModel || "default"}`,
    )
  }

  // Mark connected when Piper is ready even if STT is still warming (mic can buffer).
  setTimeout(() => {
    if (!connected && tts.ready) {
      connected = true
      emitStatus("connected")
    }
  }, 1500)

  // ── LLM Processing (local only — no OpenAI) ─────────────────────

  async function processLocalMessage(userText: string) {
    if (responseInProgress) return
    responseInProgress = true
    emitStatus("processing")

    try {
      const detected = detectSpeechLanguage(userText)
      lastUserLang = locale === "auto" ? detected : locale === "id" ? "id" : "en"
      const plan = planVoiceLocales({
        locale,
        interpret,
        detectedFromText: detected,
      })

      let llmUserText = userText
      if (plan.llmLang !== plan.userLang || (interpret && detected !== "en")) {
        const fromLang = interpret ? detected : plan.userLang
        if (fromLang !== plan.llmLang) {
          llmUserText = await translateSpeechText(userText, fromLang, plan.llmLang)
          console.log(
            `${LOG_PREFIX} Translated user ${fromLang}→${plan.llmLang}:`,
            llmUserText.slice(0, 100),
          )
        }
      }

      conversation.push({
        role: "user",
        content: llmUserText,
        timestamp: Date.now(),
      })

      const maxContext = 30
      const recentConversation = conversation.slice(-maxContext)
      const llmMessages: ChatMessage[] = recentConversation.map((m) => ({
        role: m.role,
        content: m.content,
      }))

      const llmResponse = await callLLMWithFallback(llmMessages, [], {
        allowCloud: !LOCAL_VOICE_NO_CLOUD && !isMistroSession(sessionId),
      })

      // Model comes off the response: this chain can fall through from local
      // Ollama to a cloud model mid-conversation, and the row must say which ran.
      // No requestId: this response came back from one awaited fetch, so there
      // is no redelivery to dedupe. There is also no id worth keying on — the
      // Ollama branch above uses native /api/chat, which carries none at all,
      // so a key would appear only on cloud-fallback turns. See resolveRequestId
      // in lib/ai-usage for the full rule.
      meterVoiceTurn({
        ctx: { chatSessionId, userId: params.userId, agentSessionId },
        modelId: llmResponse.model,
        provider: llmResponse.model.includes("gpt") ? "openai" : "ollama",
        usage: llmResponse.usage,
        promptText: llmMessages.map((m) => m.content).join("\n"),
        completionText: llmResponse.content,
      })

      if (llmResponse.content) {
        const cleanContent = stripThinkingContent(llmResponse.content)
        if (!cleanContent.trim()) {
          console.warn(`${LOG_PREFIX} Empty content after stripping think blocks`)
          return
        }
        conversation.push({
          role: "assistant",
          content: cleanContent,
          timestamp: Date.now(),
        })

        let speakText = cleanContent
        const ttsLang = interpret ? lastUserLang : plan.ttsLang
        if (ttsLang !== plan.llmLang) {
          speakText = await translateSpeechText(
            cleanContent,
            plan.llmLang,
            ttsLang,
          )
          console.log(
            `${LOG_PREFIX} Translated reply ${plan.llmLang}→${ttsLang}:`,
            speakText.slice(0, 100),
          )
        }

        speakText = sanitizeSpeechText(speakText)
        transcript.push(`[assistant] ${speakText}`)
        responseCb(speakText)
        speakLocalized(speakText, ttsLang)
      }
    } catch (err) {
      const errorMsg = `Error processing message: ${(err as Error).message}`
      console.error(`${LOG_PREFIX} ${errorMsg}`)
      errorCb(new Error(errorMsg))

      try {
        speakLocalized(
          lastUserLang === "id"
            ? "Maaf, terjadi kesalahan. Silakan coba lagi."
            : "I encountered an error processing that. Please try again.",
          lastUserLang,
        )
      } catch {
        // Non-critical
      }
    } finally {
      responseInProgress = false
      emitStatus("idle")
    }
  }

  // ── Play greeting ─────────────────────────────────────────────────

  const greetKey = (chatSessionId || "").trim() || sessionId
  if (!localGreetingPlayed.has(greetKey)) {
    localGreetingPlayed.add(greetKey)
    const greetingText =
      locale === "id"
        ? "Halo! Saya asisten suara lokal di mesin ini. Ada yang bisa dibantu?"
        : "Hello! I'm your local voice assistant on this machine. How can I help?"
    conversation.push({
      role: "assistant",
      content: greetingText,
      timestamp: Date.now(),
    })
    transcript.push(`[assistant] ${sanitizeSpeechText(greetingText)}`)
    setTimeout(() => {
      responseCb(greetingText)
      speakLocalized(greetingText, locale === "id" ? "id" : "en")
      emitStatus("connected")
      connected = true
    }, 250)
  } else {
    emitStatus("connected")
    connected = true
  }

  // ── Return unified session (property setters for route wiring) ──

  const session: VoiceSession = {
    engine: "local",
    sessionId,
    get connected() {
      return connected
    },

    sendAudio(chunk: string) {
      if (!connected) {
        audioBuffer.addChunk(chunk)
        stt.sendAudio(chunk)
        return
      }
      audioBuffer.addChunk(chunk)
      stt.sendAudio(chunk)
    },

    speak(text: string) {
      if (!text.trim()) return
      emitStatus("speaking")
      speakLocalized(text, lastUserLang)
    },

    stop() {
      try {
        if (sttBackend === "whisper") {
          ;(stt as unknown as LocalSTTConnection).flush()
        } else if (sttBackend === "python") {
          (stt as LocalSTTConnection).flush()
        }
      } catch {
        /* non-critical */
      }
      commitPendingUtterance()
      tts.flush()
      emitStatus("idle")
    },

    destroy() {
      onVoiceSessionEnd({
        sessionId,
        engine: "local",
        transcript,
        chatSessionId,
        userId: params.userId,
        agentSessionId,
        durationMs: Date.now() - createdAt,
        reason: localEndReasons.get(sessionId) ?? "complete",
      })
      connected = false
      stt.close()
      tts.close()
      audioBuffer.reset()
      emitStatus("error")
    },

    onTranscript: () => {},
    onResponse: () => {},
    onAudio: () => {},
    onCommand: (command, confidence) => {
      for (const cb of commandCallbacks) cb(command, confidence)
    },
    onStatus: (cb: StatusCallback) => {
      statusCallbacks.push(cb)
      cb(currentStatus)
    },
    onError: () => {},
  }

  Object.defineProperty(session, "onTranscript", {
    get: () => transcriptCb,
    set: (cb: (text: string, isFinal: boolean) => void) => {
      transcriptCb = cb
    },
    enumerable: true,
    configurable: true,
  })
  Object.defineProperty(session, "onResponse", {
    get: () => responseCb,
    set: (cb: (text: string) => void) => {
      responseCb = cb
    },
    enumerable: true,
    configurable: true,
  })
  Object.defineProperty(session, "onAudio", {
    get: () => audioCb,
    set: (cb: (chunk: string) => void) => {
      audioCb = cb
    },
    enumerable: true,
    configurable: true,
  })
  Object.defineProperty(session, "onError", {
    get: () => errorCb,
    set: (cb: (err: Error) => void) => {
      errorCb = cb
    },
    enumerable: true,
    configurable: true,
  })

  void checkWhisperHealth(whisperServerUrl || process.env.WHISPER_SERVER_URL || "http://127.0.0.1:8090")
    .then(() => {
      console.log(`${LOG_PREFIX} whisper.cpp healthy (sttBackend=${sttBackend})`)
    })
    .catch(() => {
      if (sttBackend === "whisper") {
        console.warn(
          `${LOG_PREFIX} whisper.cpp not reachable — start with: LOCAL_STT_MODEL=base.en bun run whisper:start`,
        )
      }
    })

  return session
}

/** Module-level greeting dedup for local engine. */
const localGreetingPlayed = new Set<string>()
export const localEndReasons = new Map<string, VoiceSessionEndReason>()

// ── Deepgram Engine Adapter ────────────────────────────────────────────
