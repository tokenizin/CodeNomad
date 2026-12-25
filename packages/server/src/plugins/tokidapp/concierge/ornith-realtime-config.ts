import { resolvePiperModelAndSynthesis } from "./piper-voice-catalog"
import type { PiperSynthesisParams } from "./piper-voice-catalog"

/** Ornith LLM via Ollama on :11434 (shared). Do not use :8080/:8081 — Deepgram owns those. */
export const ORNITH_OLLAMA_ORIGIN = (() => {
  const fromEnv = process.env.ORNITH_MODEL_ENDPOINT?.trim()
  if (fromEnv) {
    return fromEnv.replace(/\/$/, '').replace(/\/v1$/, '')
  }
  const ollama = process.env.OLLAMA_BASE_URL?.trim()
  if (ollama) return ollama.replace(/\/$/, '').replace(/\/v1$/, '')
  return 'http://127.0.0.1:11434'
})()
/** @deprecated Prefer ORNITH_OLLAMA_ORIGIN + /api/chat — /v1 leaves Ornith content empty (reasoning-only). */
const ORNITH_ENDPOINT = `${ORNITH_OLLAMA_ORIGIN}/v1`
export const ORNITH_MODEL =
  process.env.ORNITH_MODEL_ID?.trim() || 'ornith:latest'
/** Ornith API key (unused by Ollama; kept for future dedicated Ornith HTTP). */
export const ORNITH_API_KEY = process.env.ORNITH_API_KEY || ''
/** Default voice for Ornith engine. Override with ORNITH_DEFAULT_VOICE. */
export const ORNITH_DEFAULT_VOICE = process.env.ORNITH_DEFAULT_VOICE || 'ornith-default'
/** Prefer whisper.cpp only when LOCAL_STT_BACKEND=whisper; default is Python faster-whisper. */
export const ORNITH_USE_WHISPER =
  process.env.LOCAL_STT_BACKEND?.trim() === "whisper"

export function mapOrnithVoiceToPiper(voice: string): {
  model: string
  synthesis: PiperSynthesisParams
} {
  const key =
    voice?.trim() ||
    process.env.LOCAL_TTS_VOICE?.trim() ||
    "piper-en-female-professional"
  return resolvePiperModelAndSynthesis(key)
}

/** ── Voice Activity Detection calibration (env-var configurable) ── */

/** VAD activation threshold (0.0–1.0). Higher = less sensitive. Default: 0.7. */
const ORNITH_VAD_THRESHOLD = (() => {
  const raw = process.env.ORNITH_VAD_THRESHOLD?.trim()
  if (!raw) return 0.7
  const val = parseFloat(raw)
  return Number.isFinite(val) && val >= 0 && val <= 1 ? val : 0.7
})()

/** Audio captured before speech onset in ms. Default: 500. */
const ORNITH_VAD_PREFIX_PADDING_MS = (() => {
  const raw = process.env.ORNITH_VAD_PREFIX_PADDING_MS?.trim()
  if (!raw) return 500
  const val = parseInt(raw, 10)
  return Number.isFinite(val) && val > 0 ? val : 500
})()

/** Silence duration before end-of-turn in ms. Default: 500. */
const ORNITH_VAD_SILENCE_DURATION_MS = (() => {
  const raw = process.env.ORNITH_VAD_SILENCE_DURATION_MS?.trim()
  if (!raw) return 500
  const val = parseInt(raw, 10)
  return Number.isFinite(val) && val > 0 ? val : 500
})()

export const WORKSPACE_ROOT = process.env.CLI_WORKSPACE_ROOT || process.cwd()
export const STARGUARD_BASE = process.env.STARGUARD_BASE_URL || "https://tokenizin.com"
