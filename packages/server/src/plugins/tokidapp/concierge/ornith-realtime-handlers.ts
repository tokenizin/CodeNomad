import type { LocalSTTConnection } from "./local-stt"
import { ORNITH_API_KEY, ORNITH_MODEL, ORNITH_OLLAMA_ORIGIN } from "./ornith-realtime-config"
import { getOrnithLatency, setLatencyMetric } from "./ornith-realtime-state"
import type { OrnithSession } from "./ornith-realtime-state"
import { meterVoiceTurn, ollamaUsage } from "../../../lib/ai-usage"
import type { ResolvedUsage } from "../../../lib/ai-usage"
import { VOICE_INSTRUCTIONS, sanitizeSpeechText } from "./speech-sanitize"
import { pickPiperVoiceForLocale, resolvePiperModelAndSynthesis } from "./piper-voice-catalog"
import { pickVoxCpmVoiceForLocale } from "./voxcpm-tts"
import { runOrnithTool } from "./ornith-realtime-exec"
import { tools } from "./ornith-realtime-tools"
import { translateSpeechText } from "./voice-translate"

function encodeAudioForOrnith(audioData: Float32Array): string {
  // Convert Float32Array to base64 PCM16
  const buffer = new ArrayBuffer(audioData.length * 2)
  const view = new DataView(buffer)
  
  for (let i = 0; i < audioData.length; i++) {
    const sample = Math.max(-1, Math.min(1, audioData[i]))
    view.setInt16(i * 2, sample * 0x7FFF, true)
  }
  
  const uint8Array = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i])
  }
  
  return btoa(binary)
}

function decodeOrnithAudio(base64Audio: string): Float32Array {
  // Convert base64 PCM16 to Float32Array
  const binary = atob(base64Audio)
  const bytes = new Uint8Array(binary.length)
  
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  
  const view = new DataView(bytes.buffer)
  const float32Array = new Float32Array(bytes.length / 2)
  
  for (let i = 0; i < float32Array.length; i++) {
    const sample = view.getInt16(i * 2, true)
    float32Array[i] = sample / 0x7FFF
  }
  
  return float32Array
}

// ── Message Handlers ────────────────────────────────────────

export async function handleOrnithMessage(
  session: OrnithSession,
  message: string
): Promise<void> {
  try {
    const data = JSON.parse(message)
    
    switch (data.type) {
      case "session.update":
        await handleSessionUpdate(session, data.session)
        break
        
      case "input_audio_buffer.append":
        await handleAudioBuffer(session, data.audio)
        break
        
      case "input_audio_buffer.commit":
        await handleAudioCommit(session)
        break
        
      case "response.create":
        await handleResponseCreate(session, data)
        break
        
      case "conversation.item.create":
        await handleConversationItem(session, data.item)
        break
        
      default:
        console.warn(`[ornith] Unknown message type: ${data.type}`)
    }
  } catch (error) {
    console.error(`[ornith] Error handling message:`, error)
    session.ws.send(JSON.stringify({
      type: "error",
      error: { message: "Failed to process message" }
    }))
  }
}

async function handleSessionUpdate(
  session: OrnithSession,
  sessionConfig: any
): Promise<void> {
  // Update session configuration
  if (sessionConfig.output_modalities) {
    // Handle output modalities
  }
  
  if (sessionConfig.instructions) {
    // Update voice instructions
  }
  
  if (sessionConfig.audio) {
    // Update audio configuration
  }
  
  if (sessionConfig.tools) {
    // Update tools
  }
  
  // Send session.updated confirmation
  session.ws.send(JSON.stringify({
    type: "session.updated",
    session: sessionConfig
  }))
}

async function handleAudioBuffer(
  session: OrnithSession,
  audioBase64: string
): Promise<void> {
  session.pendingChunks.push(audioBase64)
  session.stt?.sendAudio(audioBase64)
}

async function handleAudioCommit(session: OrnithSession): Promise<void> {
  // Local STT uses VAD / streaming — flush forces a final transcript when available.
  session.pendingChunks = []
  try {
    const stt = session.stt as LocalSTTConnection | undefined
    if (stt && typeof stt.flush === "function") {
      stt.flush()
    }
  } catch (error) {
    console.error(`[ornith] Audio commit/flush error:`, error)
  }
}

export async function handleResponseCreate(
  session: OrnithSession,
  data: any
): Promise<void> {
  if (session.responseInProgress) {
    // Queue the response
    session.pendingResponseQueue.push(() => handleResponseCreate(session, data))
    return
  }

  session.responseInProgress = true
  const responseStart = Date.now()

  try {
    // Get the last user message
    const lastUserMessage = session.transcript
      .filter(t => t.startsWith('User: '))
      .pop()
      ?.replace('User: ', '')

    if (!lastUserMessage) {
      session.responseInProgress = false
      return
    }

    // Native Ollama /api/chat + think:false — /v1 streams empty content for Ornith
    const response = await fetch(`${ORNITH_OLLAMA_ORIGIN}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ORNITH_API_KEY && { Authorization: `Bearer ${ORNITH_API_KEY}` }),
      },
      body: JSON.stringify({
        model: ORNITH_MODEL,
        messages: [
          {
            role: 'system',
            content:
              VOICE_INSTRUCTIONS +
              (session.interpret
                ? "\n\nUser speech may be translated from Indonesian. Reply in clear English; the system speaks the reply in the user's language."
                : session.locale === "id"
                  ? "\n\nThe user speaks Indonesian. Reply in Bahasa Indonesia."
                  : ""),
          },
          { role: 'user', content: lastUserMessage },
        ],
        tools: tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        })),
        stream: true,
        think: false,
      }),
    })

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => '')
      console.error(`[ornith] chat failed ${response.status}:`, errText.slice(0, 400))
      session.responseInProgress = false
      return
    }

    const reader = response.body.getReader()
    let fullResponse = ''
    let lineBuf = ''
    // Ollama puts the token counts on the terminal `done` chunk only — read
    // them as they stream past or they are gone once the loop exits.
    let usage: ResolvedUsage | null = null

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      lineBuf += new TextDecoder().decode(value, { stream: true })
      const lines = lineBuf.split('\n')
      lineBuf = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = JSON.parse(trimmed) as {
            message?: {
              content?: string
              tool_calls?: Array<{
                id?: string
                function?: { name?: string; arguments?: unknown }
              }>
            }
            done?: boolean
          }
          usage = ollamaUsage(parsed) ?? usage
          const content = parsed.message?.content
          if (content) {
            fullResponse += content
            // Stream TTS only for monolingual EN — interpret/ID needs full text first
            if (!session.interpret && session.locale !== "id") {
              await sendAudioChunk(session, content)
            }
          }
          const toolCalls = parsed.message?.tool_calls
          if (toolCalls?.length) {
            for (const toolCall of toolCalls) {
              await handleToolCall(session, {
                id: toolCall.id,
                function: {
                  name: toolCall.function?.name,
                  arguments:
                    typeof toolCall.function?.arguments === 'string'
                      ? toolCall.function.arguments
                      : JSON.stringify(toolCall.function?.arguments ?? {}),
                },
              })
            }
          }
        } catch {
          // ignore partial JSON
        }
      }
    }
    
    // VoxCPM2 speaks sentences: whatever the model wrote after its last full stop is still buffered.
    if (!session.interpret && session.locale !== "id") await flushBufferedSpeech(session)

    // No requestId: Ollama's native /api/chat carries no response id at all,
    // and this stream is consumed once. A generated key is the right one here.
    meterVoiceTurn({
      ctx: session,
      modelId: ORNITH_MODEL,
      provider: "ollama",
      usage,
      promptText: lastUserMessage,
      completionText: fullResponse,
    })

    // Add response to transcript
    if (fullResponse) {
      session.transcript.push(`Assistant: ${fullResponse}`)
      if (session.interpret || session.locale === "id") {
        await sendAudioChunk(session, fullResponse, { complete: true })
      }
    }
    
  } catch (error) {
    console.error(`[ornith] Response creation error:`, error)
  } finally {
    session.speechBuffer?.reset() // a failed response must not leak its tail into the next one
    // Track total response latency
    setLatencyMetric(session.sessionId, 'responseMs', Date.now() - responseStart)

    session.responseInProgress = false

    // Process queued responses
    if (session.pendingResponseQueue.length > 0) {
      const nextResponse = session.pendingResponseQueue.shift()
      if (nextResponse) {
        await nextResponse()
      }
    }
  }
}

/**
 * Speak `text`. Piper sessions speak every delta immediately (unchanged). VoxCPM2 sessions buffer deltas into sentences;
 * pass `complete` when `text` is a whole reply so nothing is left waiting for a terminator.
 */
async function sendAudioChunk(
  session: OrnithSession,
  text: string,
  options: { complete?: boolean } = {},
): Promise<void> {
  if (!session.speechBuffer) return speakText(session, text)
  const sentences = session.speechBuffer.push(text)
  if (options.complete) sentences.push(...session.speechBuffer.flush())
  for (const sentence of sentences) await speakText(session, sentence)
}

async function flushBufferedSpeech(session: OrnithSession): Promise<void> {
  for (const sentence of session.speechBuffer?.flush() ?? []) await speakText(session, sentence)
}

async function speakText(
  session: OrnithSession,
  text: string
): Promise<void> {
  const chunkStart = Date.now()
  let spoken = sanitizeSpeechText(text)
  if (!spoken.trim()) return

  if (!session.tts) {
    console.error('[ornith] Local TTS not initialized')
    return
  }

  try {
    // Interpret: LLM English → user language for speech
    if (session.interpret && session.lastUserLang !== "en") {
      spoken = await translateSpeechText(spoken, "en", session.lastUserLang)
    } else if (session.locale === "id" && !session.interpret) {
      // monolingual ID — leave as-is (model should reply in ID)
    }

    const ttsLang = session.interpret
      ? session.lastUserLang
      : session.locale === "id"
        ? "id"
        : "en"
    const profile = pickPiperVoiceForLocale(session.piperVoiceId, ttsLang)
    const resolved = resolvePiperModelAndSynthesis(profile.id)

    if (getOrnithLatency(session.sessionId).firstAudioMs === 0) {
      setLatencyMetric(session.sessionId, 'firstAudioMs', Date.now() - chunkStart)
    }
    session.tts.speak(spoken, {
      piper: { voice: resolved.model, ...resolved.synthesis },
      vox: session.voxVoice
        ? { voice: pickVoxCpmVoiceForLocale(session.voxVoice, ttsLang === "id" ? "id" : "en") }
        : undefined,
    })
    session.tts.flush()
  } catch (error) {
    console.error(`[ornith] Audio chunk error:`, error)
  }
}

async function handleToolCall(
  session: OrnithSession,
  toolCall: any
): Promise<void> {
  const { id, function: func } = toolCall
  
  if (func && func.name) {
    try {
      const result = await runOrnithTool(func.name, func.arguments || "{}", session)
      
      // Send tool result
      session.ws.send(JSON.stringify({
        type: "conversation.item.created",
        item: {
          id: `item_${Date.now()}`,
          type: "function_call_output",
          call_id: id,
          output: result
        }
      }))
      
      // Add to transcript
      session.transcript.push(`Tool: ${func.name} → ${result.substring(0, 100)}...`)
    } catch (error) {
      console.error(`[ornith] Tool call error:`, error)
    }
  }
}

async function handleConversationItem(
  session: OrnithSession,
  item: any
): Promise<void> {
  if (item.type === "message" && item.role === "user") {
    // Handle text input
    const text = item.content?.[0]?.text
    if (text) {
      session.transcript.push(`User: ${text}`)
      
      // Trigger response
      await handleResponseCreate(session, {})
    }
  }
}

// ── Export Functions ─────────────────────────────────────────
