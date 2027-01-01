/**
 * Lets a voice session speak as Mistro, on this machine only: work titles and goals must not reach a cloud engine, so
 * only the engines below know of it. They ask here for their instructions and tools; a session that is not
 * Mistro's gets back what it came with. Mistro has its own few tools and no others, whatever a model asks for.
 */
import type { VoiceEngine } from "../plugins/tokidapp/concierge/voice-fallback.js"
import type { Mistro } from "./assistant.js"
import { MISTRO_TOOLS, isMistroTool } from "./tools.js"

/** In the order they are tried. Not the browser's own speech: it may send the audio to the browser's maker. */
export const MISTRO_ENGINES: VoiceEngine[] = ["ultron", "local"]

let mistro: Mistro | null = null
const sessions = new Set<string>()

export function setMistro(instance: Mistro | null): void {
  mistro = instance
}

/** True when the session spoke as someone else until now, and has to start again. */
export function setMistroSession(sessionId: string, on: boolean): boolean {
  const was = sessions.has(sessionId)
  if (on && mistro) sessions.add(sessionId)
  else sessions.delete(sessionId)
  return was !== sessions.has(sessionId)
}

export const isMistroSession = (sessionId: string | undefined) => sessionId !== undefined && sessions.has(sessionId)

export async function mistroInstructions(sessionId: string): Promise<string | null> {
  return mistro && isMistroSession(sessionId) ? mistro.instructions(true) : null
}

/** In the chat completions form, in which each definition sits under `function`. */
export function voiceTools<T>(sessionId: string, tools: T): T {
  if (!isMistroSession(sessionId)) return tools
  return MISTRO_TOOLS.map(({ type, ...definition }) => ({ type, function: definition })) as unknown as T
}

/** Null when the tool is not for Mistro to run here. */
export async function runVoiceTool(sessionId: string | undefined, name: string, args: string): Promise<string | null> {
  if (!mistro || !isMistroSession(sessionId)) return null
  return isMistroTool(name) ? mistro.runTool(name, args) : "Mistro cannot do that."
}

/** Writes down what is said, from the messages the engines send to the page. */
export function recordSpeech<S extends { send: (message: string) => void }>(sessionId: string, socket: S): S {
  let reply = ""
  return {
    ...socket,
    send(message: string) {
      socket.send(message)
      if (!mistro || !isMistroSession(sessionId)) return
      let said: { type?: string; content?: unknown; delta?: unknown }
      try {
        said = JSON.parse(message)
      } catch {
        return
      }
      const content = typeof said.content === "string" ? said.content : ""
      if (said.type === "user_transcript") mistro.record("owner", content)
      else if (said.type === "stream") reply += typeof said.delta === "string" ? said.delta : ""
      else if (said.type === "message" && !content.startsWith("⚠️")) {
        reply = ""
        mistro.record("mistro", content)
      } else if (said.type === "voice_stream_complete") {
        mistro.record("mistro", reply)
        reply = ""
      }
    },
  }
}
