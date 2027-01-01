import { OPENAI_API_KEY, REALTIME_MODEL, REALTIME_REASONING_EFFORT, STARGUARD_BASE, SUPPORTS_REASONING, WORKSPACE_ROOT, buildRealtimeInputAudioConfig } from "./openai-realtime-config"
import { REALTIME_URL, extractUserTranscript, flushPendingForSession, hashSafetyId } from "./openai-realtime-audio"
import { sessions, voiceGreetingPlayedForChatSession } from "./openai-realtime-state"
import type { RealtimeSession } from "./openai-realtime-state"
import { normalizeRealtimeVoice } from "./realtime-voices"
import type { RealtimeVoiceId } from "./realtime-voices"
import { VOICE_INSTRUCTIONS, sanitizeAsrText, sanitizeSpeechText, stringifyToolResultForSpeech } from "./speech-sanitize"
import WebSocket from "ws"
import { executeTool } from "./openai-realtime-exec"
import { getMcpToolDefinitions } from "./mcp-tools-helper"
import { markSessionActivity, startHeartbeat, stopHeartbeat } from "./openai-realtime-relay"
import { meterVoiceTurn, openAiUsage } from "../../../lib/ai-usage"
import { openVoiceAgentSession } from "./voice-session-start"
import { tools } from "./openai-realtime-tools"
import { voiceTools } from "../../../control/voice"

export { classifyTaskEvent, relayTaskEvent, relayToVoice } from "./openai-realtime-relay"
export type { RelayUrgency } from "./openai-realtime-relay"
export { buildRealtimeInputAudioConfig, resolveRealtimeNoiseReduction, resolveTranscriptionLanguage } from "./openai-realtime-config"
export { cancelRealtimeResponse, clearAudioBuffer, commitAudioBuffer, endVoiceSession, ensureSingleUserSession, getRealtimeSession, getRealtimeSessionForUser, getRealtimeSessionVoice, hasEnoughInputAudio, resetInputAudio, sendAudioChunk, startVoiceSession } from "./openai-realtime-audio"
export { executeTool } from "./openai-realtime-exec"
export { isDestructiveVoiceNode } from "./openai-realtime-state"

export function createRealtimeSession(
  sessionId: string,
  onAudioDelta: (base64: string) => void,
  onTextDelta: (text: string) => void,
  onError: (error: string) => void,
  onReady?: () => void,
  onUserTranscript?: (text: string) => void,
  onUserTranscriptDelta?: (text: string) => void,
  onResponseDone?: () => void,
  outputVoice: RealtimeVoiceId = normalizeRealtimeVoice(undefined),
  userId?: string,
  /** Optional enriched instructions appended to VOICE_INSTRUCTIONS.
   *  Used to inject architecture knowledge base digest at session start. */
  enrichedInstructions?: string,
  /** StarWorld / chat-html DB session — greeting plays once per this id. */
  chatSessionId?: string,
  /** Send a message to the frontend client WebSocket (not the OpenAI WS). */
  sendToClient?: (msg: string) => void,
  /** ISO-639-1 language the user speaks; omit to let the model detect it. */
  transcriptionLanguage?: string,
): RealtimeSession {
  console.log("[openai-realtime] createRealtimeSession sessionId:", sessionId, "hasKey:", !!OPENAI_API_KEY, "keyPrefix:", OPENAI_API_KEY ? OPENAI_API_KEY.substring(0, 8) + "..." : "none")
  if (!OPENAI_API_KEY) {
    const msg = "OPENAI_API_KEY is not configured. Voice mode requires an OpenAI API key."
    console.error("[openai-realtime]", msg)
    onError(msg)
    // Return a stub session that never connects
    const stubWs = new WebSocket("wss://localhost:0") as any
    stubWs.readyState = 3 // CLOSED
    return {
      ws: stubWs,
      sessionId,
      connected: false,
      outputVoice: normalizeRealtimeVoice(outputVoice),
      toolCallbacks: new Map(),
      audioBytes: 0,
      pendingChunks: [],
      onReady,
      responseInProgress: false,
      pendingResponseQueue: [],
      transcript: [],
      lastActivityAt: Date.now(),
      idleHeartbeats: 0,
      chatSessionId,
      userId,
      connectedAt: Date.now(),
    }
  }

  // ── MCP Tool Discovery (async, non-blocking) ──────────────
  // Discover MCP tools in the background. They'll be added to the session
  // before the WS connection is established. Discovery is cached per session.
  // Fall back to process.cwd() — readMcpConfig returns {} if opencode.json
  // is not found at that path, so discovery degrades gracefully.
  const mcpWorkspaceRoot = process.cwd()
  const mcpToolsPromise = getMcpToolDefinitions(sessionId, mcpWorkspaceRoot).catch((err) => {
    console.warn("[openai-realtime] MCP tool discovery failed:", (err as Error).message)
    return [] as Array<{ type: "function"; name: string; description: string; parameters: Record<string, unknown> }>
  })

  const wsHeaders: Record<string, string> = {
    "Authorization": `Bearer ${OPENAI_API_KEY}`,
  }
  if (userId) {
    wsHeaders["OpenAI-Safety-Identifier"] = hashSafetyId(userId)
  }

  console.log("[openai-realtime] connecting to OpenAI Realtime URL:", REALTIME_URL)
  const ws = new WebSocket(REALTIME_URL, ["realtime"], { headers: wsHeaders })

  const voice = normalizeRealtimeVoice(outputVoice)

  const session: RealtimeSession = {
    ws,
    sessionId,
    connected: false,
    outputVoice: voice,
    toolCallbacks: new Map(),
    audioBytes: 0,
    pendingChunks: [],
    onReady,
    responseInProgress: false,
    pendingResponseQueue: [],
    transcript: [],
    sendToClient,
    lastActivityAt: Date.now(),
    idleHeartbeats: 0,
    chatSessionId,
    userId,
    connectedAt: Date.now(),
  }

  /** Send response.create, guarding against concurrent responses */
  function sendResponseCreate() {
    if (session.responseInProgress) {
      console.log("[openai-realtime] response already in progress, queuing for session:", sessionId)
      session.pendingResponseQueue.push(() => {
        if (session.connected) {
          session.responseInProgress = true
          session.ws.send(JSON.stringify({ type: "response.create" }))
        }
      })
      return
    }
    session.responseInProgress = true
    session.ws.send(JSON.stringify({ type: "response.create" }))
  }

  /** Cancel the current in-progress response so a new one can start */
  function cancelCurrentResponse() {
    if (session.responseInProgress) {
      session.ws.send(JSON.stringify({ type: "response.cancel" }))
      session.responseInProgress = false
      // Drain any queued responses
      const next = session.pendingResponseQueue.shift()
      if (next) next()
    }
  }

  ws.addEventListener("open", async () => {
    console.log("[openai-realtime] OpenAI WS connected for session:", sessionId)
    session.connected = true
    session.lastActivityAt = Date.now()
    startHeartbeat(session)
    flushPendingForSession(session)

    const instructions = enrichedInstructions
      ? VOICE_INSTRUCTIONS + "\n\n" + enrichedInstructions
      : VOICE_INSTRUCTIONS

    // Await MCP tool discovery before sending session.update
    const mcpToolDefs = await mcpToolsPromise
    const allTools = voiceTools(sessionId, mcpToolDefs.length > 0 ? [...(tools as unknown[]), ...mcpToolDefs] : tools, "realtime")
    if (mcpToolDefs.length > 0) {
      console.log(`[openai-realtime] Loaded ${mcpToolDefs.length} MCP tools for session:`, sessionId)
    }

    const config = {
      type: "session.update",
      session: {
        type: "realtime",
        output_modalities: ["audio"],
        instructions,
        ...(SUPPORTS_REASONING ? { reasoning: { effort: REALTIME_REASONING_EFFORT } } : {}),
        audio: {
          input: buildRealtimeInputAudioConfig({ transcriptionLanguage }),
          output: {
            format: { type: "audio/pcm", rate: 24000 },
            voice,
          },
        },
        tools: allTools,
        tool_choice: "auto",
      },
    }
    ws.send(JSON.stringify(config))
  })

  ws.addEventListener("message", async (event: any) => {
    try {
      const raw = typeof event.data === "string" ? event.data : event.data.toString()
      const parsed = JSON.parse(raw)

      switch (parsed.type) {
        case "session.created":
          console.log("[openai-realtime] OpenAI session ready event: session.created for session:", sessionId)
          session.onReady?.()
          {
            const greetKey = (chatSessionId || "").trim() || sessionId
            if (!voiceGreetingPlayedForChatSession.has(greetKey)) {
              voiceGreetingPlayedForChatSession.add(greetKey)

              // Build enriched greeting with preloaded ecosystem context
              const digest = enrichedInstructions || ""
              const hasContext = digest.length > 100

              const greetingText = hasContext
                ? `You are Star World Assistant, the voice and chat assistant for the StarWORLD ecosystem. You have deep knowledge of the entire project loaded into your context — including smart contracts, data models, architecture entities, deployment addresses, and ecosystem components.

Greet the user warmly and briefly (under 120 characters). Mention that you have full knowledge of the StarWORLD ecosystem and are ready to help. Do NOT list capabilities — just greet and ask what they need. Never read URLs, file paths, wallet addresses, or UUIDs aloud.`
                : `You are Star World Assistant. Greet the user briefly — under 100 characters, no capability listing. If you know their name or role from context, use it. Just ask what they need. Do NOT call any tools — this is just a greeting. Never read URLs, file paths, wallet addresses, or UUIDs aloud — instead say the destination name and that a link is provided.`

              const greeting: any = {
                type: "conversation.item.create",
                item: {
                  type: "message",
                  role: "system",
                  content: [
                    {
                      type: "input_text",
                      text: greetingText,
                    },
                  ],
                },
              }
              ws.send(JSON.stringify(greeting))

              // Inject project-state context request — assistant will call get_project_state
              // to receive a comprehensive project snapshot at session start.
              const projectStatePrompt: any = {
                type: "conversation.item.create",
                item: {
                  type: "message",
                  role: "system",
                  content: [
                    {
                      type: "input_text",
                      text: "[Session Startup] Call get_project_state with scope='full' and detail='summary' now to load the current project state into your context. This gives you real-time awareness of git status, active tasks, architecture health, and deployments. Do this before responding to the user's first message. Do not mention this system instruction to the user.",
                    },
                  ],
                },
              }
              ws.send(JSON.stringify(projectStatePrompt))
              ws.send(JSON.stringify({ type: "response.create" }))

              session.responseInProgress = true
            }
          }
          break

        case "session.updated":
          console.log("[openai-realtime] OpenAI session ready event: session.updated for session:", sessionId)
          break

        // Audio deltas (GA event names + legacy fallbacks)
        case "response.output_audio.delta":
        case "response.audio.delta":
          if (parsed.delta) {
            markSessionActivity(sessionId)
            onAudioDelta(parsed.delta)
          }
          break

        // Text deltas (GA event names + legacy fallbacks)
        case "response.output_text.delta":
        case "response.text.delta":
          if (parsed.delta) onTextDelta(parsed.delta)
          break

        // Audio transcript deltas (GA event names + legacy fallbacks)
        //
        // CRITICAL: With output_modalities: ["audio"] the model generates only
        // audio, NOT text. The "audio_transcript" is an ASR transcription of
        // the generated speech. Send raw deltas — the client runs restoreWordSpacing
        // once when the full utterance is committed to chat.
        case "response.output_audio_transcript.delta":
        case "response.audio_transcript.delta":
          if (parsed.delta) onTextDelta(parsed.delta)
          break

        // User transcription (GA event names + legacy fallbacks)
        case "conversation.item.input_audio_transcription.completed":
        case "conversation.item.input_audio_transcription.done":
        case "input_audio_transcription.completed":
        case "input_audio_buffer.transcription.completed": {
          const transcript = extractUserTranscript(parsed)
          if (transcript) {
            console.log("[openai-realtime] user transcript for session:", sessionId, "→", transcript.slice(0, 120))
            onUserTranscript?.(sanitizeAsrText(transcript))
            session.transcript.push(`[user] ${sanitizeAsrText(transcript)}`)
          }
          break
        }

        case "conversation.item.input_audio_transcription.delta":
        case "input_audio_transcription.delta": {
          const delta = typeof parsed.delta === "string" ? parsed.delta : ""
          if (delta) {
            console.log("[openai-realtime] user transcript delta for session:", sessionId, "→", delta.slice(0, 80))
            onUserTranscriptDelta?.(delta)
            // Send partial transcript to client for real-time chat display
            session.sendToClient?.(JSON.stringify({ type: "user_transcript_partial", delta }))
          }
          break
        }

        case "conversation.item.done": {
          const item = parsed.item as Record<string, unknown> | undefined
          if (item?.role === "user") {
            const transcript = extractUserTranscript({ item })
            if (transcript) {
              console.log("[openai-realtime] user transcript (item.done) for session:", sessionId, "→", transcript.slice(0, 120))
              onUserTranscript?.(sanitizeAsrText(transcript))
              session.transcript.push(`[user] ${sanitizeAsrText(transcript)}`)
            }
          }
          break
        }

        case "input_audio_buffer.speech_started":
          console.log("[openai-realtime] VAD speech_started for session:", sessionId)
          break

        case "input_audio_buffer.speech_stopped":
          console.log("[openai-realtime] VAD speech_stopped for session:", sessionId)
          break

        // Response done (GA event names + legacy fallbacks)
        case "response.done":
        case "response.completed":
          session.responseInProgress = false
          // Realtime reports usage on this event and nowhere else, under
          // input_tokens/output_tokens rather than prompt/completion.
          //
          // The two case labels above are the GA and legacy names for the same
          // event, so only one should ever arrive — but "should" is not what a
          // ledger runs on. Keying the row on OpenAI's own response id means a
          // redelivery under either name collides on the unique index instead
          // of billing the turn twice. Absent id falls back to a generated key:
          // a constant one would swallow every turn after the first.
          meterVoiceTurn({
            ctx: session,
            modelId: REALTIME_MODEL,
            provider: "openai",
            requestId: parsed.response?.id ? `openai_${parsed.response.id}` : undefined,
            usage: openAiUsage(parsed.response),
          })
          onResponseDone?.()
          // With VAD, the server auto-resumes listening after response completes.
          // Notify client that voice is ready again.
          session.onReady?.()
          // Drain any queued response.create requests
          {
            const next = session.pendingResponseQueue.shift()
            if (next) next()
          }
          // Flush audio chunks that were buffered during response generation
          flushPendingForSession(session)
          break

        case "conversation.item.created":
          break

        // Function call (GA event names + legacy fallbacks)
        case "response.function_call_arguments.done": {
          const toolName = parsed.name
          const args = parsed.arguments || "{}"

          // A long-running tool turns the silence heartbeat into a progress update.
          session.activeToolName = toolName
          markSessionActivity(sessionId)

          // Skip response.cancel for wait_for_user — it's a no-op tool
          if (toolName !== "wait_for_user") {
            cancelCurrentResponse()
          }

          const TOOL_TIMEOUT_MS = 30_000
          const result = await Promise.race([
            executeTool(toolName, args, {
              workspaceRoot: WORKSPACE_ROOT,
              starguardBase: STARGUARD_BASE,
              sessionId: session.sessionId,
              sendFn: (msg: string) => session.sendToClient?.(msg),
            }),
            new Promise<string>((resolve) =>
              setTimeout(
                () =>
                  resolve(
                    JSON.stringify({
                      error: true,
                      type: "timeout",
                      message: `Tool "${toolName}" timed out after ${TOOL_TIMEOUT_MS / 1000}s. The database or external service may be slow — please retry or simplify the request.`,
                    }),
                  ),
                TOOL_TIMEOUT_MS,
              ),
            ),
          ])

          // Extract tool result text and generatedFiles metadata from structured JSON.
          // Structured results (builder, generate_file) carry extra info beyond the text.
          let toolResultText = result
          let generatedFiles: Array<{ url: string; fileName: string; fileSize: number; mimeType: string }> | undefined

          // Send tool_result to frontend for UI rendering (supports uiResource, generatedFiles)
          try {
            const parsedResult = JSON.parse(result)
            if (parsedResult.type === "builder" && parsedResult.content) {
              // Send a tool_result message with uiResource for the Builder Framework
              session.sendToClient?.(JSON.stringify({
                type: "tool_result",
                id: parsed.call_id || `voice-${Date.now()}`,
                tool: toolName,
                status: "complete",
                summary: parsedResult.title || "Generated UI",
                uiResource: {
                  type: "builder",
                  content: JSON.stringify(parsedResult.content),
                  title: parsedResult.title,
                },
              }))
            } else if (parsedResult.type === "generate_file_result") {
              toolResultText = parsedResult.text
              generatedFiles = [{
                url: parsedResult.url,
                fileName: parsedResult.fileName,
                fileSize: parsedResult.fileSize || 0,
                mimeType: parsedResult.mimeType || "text/plain",
              }]
              // Send a tool_result message with generatedFiles for DownloadableAttachment rendering
              session.sendToClient?.(JSON.stringify({
                type: "tool_result",
                id: parsed.call_id || `voice-${Date.now()}`,
                tool: toolName,
                status: "complete",
                summary: `Generated file: ${parsedResult.fileName}`,
                generatedFiles,
              }))
            }
          } catch {
            // Not JSON or not a structured result — continue with normal flow
          }

          // Tool finished — heartbeats go back to idle check-ins.
          session.activeToolName = undefined
          markSessionActivity(sessionId)

          // Redact identifiers BEFORE the model sees them. Sanitizing the
          // assistant transcript afterwards cannot un-speak generated audio,
          // so the only reliable control is to never hand the model a raw
          // UUID, cuid, wallet address, URL or credential to read out.
          let speechSafeToolResult: string
          try {
            speechSafeToolResult = stringifyToolResultForSpeech(JSON.parse(toolResultText))
          } catch {
            // Not JSON — redact it as plain text.
            speechSafeToolResult = sanitizeSpeechText(toolResultText)
          }

          ws.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: parsed.call_id,
                output: speechSafeToolResult,
              },
            }),
          )

          // Only create new response for non-wait tools
          if (toolName !== "wait_for_user") {
            sendResponseCreate()
          }
          break
        }

        case "error": {
          const message = parsed.error?.message || "OpenAI Realtime error"
          if (/buffer too small|buffer only has 0/i.test(message)) break
          if (/cancellation failed|no active response found/i.test(message)) {
            console.log("[openai-realtime] Benign cancel race for session:", sessionId, "—", message)
            session.responseInProgress = false
            break
          }
          // If there's an "active response in progress" error, reset the tracking state
          // and do NOT propagate to the client — this is a recoverable server-side race.
          if (/active response in progress/i.test(message)) {
            console.log("[openai-realtime] Active response error — resetting response state and processing queue")
            session.responseInProgress = false
            // Process any queued responses after a short delay
            setTimeout(() => {
              while (session.pendingResponseQueue.length > 0) {
                const next = session.pendingResponseQueue.shift()!
                next()
              }
            }, 100)
          } else {
            // Generic error: reset the responseInProgress flag to prevent it
            // from getting stuck (e.g. after a failed input_image fetch).
            // Without this, the voice session goes completely silent — no
            // subsequent utterances or text injections can trigger a response.
            session.responseInProgress = false
            // Flush the pending queue so any queued injection retries
            setTimeout(() => {
              while (session.pendingResponseQueue.length > 0) {
                const next = session.pendingResponseQueue.shift()!
                next()
              }
            }, 500)
            onError(message)
          }
          break
        }

        case "rate_limits.updated":
          break
      }
    } catch {
      // Ignore parse errors
    }
  })

  ws.addEventListener("error", (err: any) => {
    console.log("[openai-realtime] OpenAI WS error for session:", sessionId, "error:", err?.message || String(err))
    onError("OpenAI Realtime connection error")
    session.connected = false
  })

  ws.addEventListener("close", (event: any) => {
    console.log("[openai-realtime] OpenAI WS closed for session:", sessionId, "code:", event?.code, "reason:", event?.reason)
    session.connected = false
    stopHeartbeat(session)
    sessions.delete(sessionId)
  })

  sessions.set(sessionId, session)

  // Open the accounting row alongside the socket. Fire-and-forget: the
  // conversation must not wait on, or fail because of, a database write.
  void openVoiceAgentSession({
    chatSessionId,
    engine: "openai",
    model: REALTIME_MODEL,
  }).then((agentSessionId) => {
    if (agentSessionId) session.agentSessionId = agentSessionId
  })

  return session
}

// ── Audio Relay ──────────────────────────────────────────────
