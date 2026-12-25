import type { DeepgramVoiceId } from "./deepgram-speech"

export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434"
export const OLLAMA_PRIMARY_MODEL = process.env.OLLAMA_PRIMARY_MODEL?.trim() || "llama3.1:8b"
export const OLLAMA_FALLBACK_MODEL = process.env.OLLAMA_FALLBACK_MODEL?.trim() || "qwen3:8b"
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY || ""
export const CLOUD_MODEL = "gpt-4o-mini"

export const PRIMARY_MODEL_TIMEOUT = parseInt(process.env.PRIMARY_MODEL_TIMEOUT || "15000", 10)
export const FAST_FALLBACK_TIMEOUT = parseInt(process.env.FAST_FALLBACK_TIMEOUT || "10000", 10)
export const CLOUD_FALLBACK_TIMEOUT = parseInt(process.env.CLOUD_FALLBACK_TIMEOUT || "10000", 10)

export const WORKSPACE_ROOT = process.env.CLI_WORKSPACE_ROOT || process.cwd()
export const STARGUARD_BASE = process.env.STARGUARD_BASE_URL || "https://tokenizin.com"

/** Default voice for Deepgram Aura-2 TTS. */
export const DEFAULT_VOICE: DeepgramVoiceId = "aura-asteria-en"

// ── Tool Definitions (OpenAI function-calling format) ─────────
