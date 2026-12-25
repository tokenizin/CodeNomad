export const OPENAI_API_KEY = process.env.OPENAI_API_KEY || ""
/** Default: gpt-realtime-2 (GA). Override with OPENAI_REALTIME_MODEL. */
export const REALTIME_MODEL =
  process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-2"
/** Reasoning effort: minimal, low, medium, high, xhigh. Default: low. */
export const REALTIME_REASONING_EFFORT =
  process.env.OPENAI_REALTIME_REASONING_EFFORT?.trim() || "low"

/**
 * Realtime models that accept the `reasoning` session parameter.
 *
 * Previously a literal `=== "gpt-realtime-2"`, which silently dropped reasoning
 * for every other model — including future ones. Matching by family prefix means
 * a successor (gpt-realtime-3, gpt-realtime-2-mini, …) keeps its reasoning
 * without a code change. Set OPENAI_REALTIME_REASONING=off to force it off, or
 * =on to force it on for a model this list does not yet know about.
 */
const REASONING_CAPABLE_PREFIXES = ["gpt-realtime-2", "gpt-realtime-3", "gpt-5-realtime"]

const REASONING_OVERRIDE = process.env.OPENAI_REALTIME_REASONING?.trim().toLowerCase()

export const SUPPORTS_REASONING =
  REASONING_OVERRIDE === "on"
    ? true
    : REASONING_OVERRIDE === "off"
      ? false
      : REASONING_CAPABLE_PREFIXES.some((prefix) => REALTIME_MODEL.startsWith(prefix))

/** ── Voice Activity Detection calibration (env-var configurable) ── */

/** VAD activation threshold (0.0–1.0). Higher = less sensitive. Default: 0.7.
 *  Lowered from 0.9 to catch natural speech more reliably. If background
 *  noise or playback echo triggers false VAD activations, raise back up
 *  via OPENAI_REALTIME_VAD_THRESHOLD env var. */
const REALTIME_VAD_THRESHOLD = (() => {
  const raw = process.env.OPENAI_REALTIME_VAD_THRESHOLD?.trim()
  if (!raw) return 0.7
  const val = parseFloat(raw)
  return Number.isFinite(val) && val >= 0 && val <= 1 ? val : 0.7
})()
/** Audio captured before speech onset in ms. Default: 500.
 *  Increased from 300ms to capture first syllables that were being clipped
 *  in natural speech, especially for fast speakers. */
const REALTIME_VAD_PREFIX_PADDING_MS = (() => {
  const raw = process.env.OPENAI_REALTIME_VAD_PREFIX_PADDING_MS?.trim()
  if (!raw) return 500
  const val = parseInt(raw, 10)
  return Number.isFinite(val) && val > 0 ? val : 500
})()
/** Silence duration before end-of-turn in ms. Default: 500. */
const REALTIME_VAD_SILENCE_DURATION_MS = (() => {
  const raw = process.env.OPENAI_REALTIME_VAD_SILENCE_DURATION_MS?.trim()
  if (!raw) return 500
  const val = parseInt(raw, 10)
  return Number.isFinite(val) && val > 0 ? val : 500
})()

/**
 * Input noise reduction applied by OpenAI before VAD and transcription.
 * Default `far_field` (laptop / phone mic at a distance); `near_field` for
 * headsets, `off` to disable. Override with OPENAI_REALTIME_NOISE_REDUCTION.
 *
 * This is where noise is handled. Clients must send every mic frame, silence
 * included: server VAD ends a turn by hearing silence, so a client-side noise
 * gate stops turns from ever ending.
 */
export function resolveRealtimeNoiseReduction(
  raw: string | undefined = process.env.OPENAI_REALTIME_NOISE_REDUCTION,
): { type: "far_field" | "near_field" } | null {
  const value = raw?.trim().toLowerCase()
  if (value === "off" || value === "none") return null
  if (value === "near_field") return { type: "near_field" }
  return { type: "far_field" }
}

/**
 * Transcription language (ISO-639-1) for a client locale. `auto`, unknown or
 * missing values return undefined so the model detects the language itself.
 */
export function resolveTranscriptionLanguage(locale: unknown): "en" | "id" | undefined {
  return locale === "en" || locale === "id" ? locale : undefined
}

/** `audio.input` block of the Realtime `session.update`. */
export function buildRealtimeInputAudioConfig(opts: { transcriptionLanguage?: string } = {}) {
  const noiseReduction = resolveRealtimeNoiseReduction()
  return {
    format: { type: "audio/pcm", rate: 24000 },
    transcription: {
      model: "gpt-4o-mini-transcribe",
      ...(opts.transcriptionLanguage ? { language: opts.transcriptionLanguage } : {}),
    },
    ...(noiseReduction ? { noise_reduction: noiseReduction } : {}),
    // Server-side VAD for continuous voice — auto-detects when user stops speaking.
    // Calibrate via OPENAI_REALTIME_VAD_* env vars (threshold, prefix_padding_ms, silence_duration_ms).
    turn_detection: {
      type: "server_vad",
      threshold: REALTIME_VAD_THRESHOLD,
      prefix_padding_ms: REALTIME_VAD_PREFIX_PADDING_MS,
      silence_duration_ms: REALTIME_VAD_SILENCE_DURATION_MS,
    },
  }
}

export const WORKSPACE_ROOT = process.env.CLI_WORKSPACE_ROOT || process.cwd()
export const STARGUARD_BASE = process.env.STARGUARD_BASE_URL || "https://tokenizin.com"
