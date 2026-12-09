import type { OpenCodeLiveModel, OpenCodeLiveResult, TransformedOpenCodeModel } from "./opencode-live"
import { fetchOpenCodeLiveModels, transformOpenCodeLiveModels } from "./opencode-live"

/**
 * OpenCode Go — the flat-rate OpenCode subscription endpoint.
 *
 * The model list comes from the live `GET https://opencode.ai/inference/go/openai/v1/models`
 * (see `opencode-live.ts`): it is the only source that matches what Go serves
 * today, with real limits, pricing and — importantly — the API each model is
 * reachable on. The snapshot below is only the offline fallback, used until the
 * first successful fetch or when the endpoint cannot be reached.
 *
 * The previous hand-kept list had drifted badly: three of its five ids
 * (`mimo-v2.5`, `mimo-v2.5-pro`, `grok-4.5`) are no longer served by Go, and
 * every limit was a guess (128K context vs the real 1M).
 */

/** Same shape as a live entry; the Go-specific name is kept for existing importers. */
export type OpenCodeGoModelConfig = OpenCodeLiveModel

export const OPENCODE_GO_MODELS_URL = "https://opencode.ai/inference/go/openai/v1/models"

// Snapshot of the live chat models, taken 2026-12-07. Columns: id, name, api
// format, context, input limit, max output, USD/1M input, USD/1M output, and
// capability flags T=tools R=reasoning I=image V=video A=audio.
type SnapshotRow = [string, string, string, number, number, number, number, number, string]

const SNAPSHOT: SnapshotRow[] = [
  ["deepseek-v4.1-flash", "DeepSeek V4.1 Flash 1017", "chat-completions", 1000000, 1000000, 384000, 0.15, 0.6, "TRI--"],
  ["deepseek-v4-pro", "DeepSeek V4 Pro", "chat-completions", 1000000, 1000000, 384000, 0.66, 1.98, "TR---"],
  ["glm-5.3", "GLM-5.3", "chat-completions", 1000000, 1000000, 131072, 1.4, 4.4, "TR---"],
  ["grok-4.7", "Grok 4.7", "responses", 500000, 500000, 500000, 2, 6, "TRI--"],
  ["muse-spark-1.2-contributor", "Muse Spark 1.2 Contributor", "responses", 1048576, 1048576, 131072, 0.1, 0.2, "TRIVA"],
  ["muse-spark-1.3-contributor", "Muse Spark 1.3 Contributor", "responses", 1048576, 1048576, 131072, 0.1, 0.2, "TRIVA"],
  ["glm-5.3-flash", "GLM-5.3-Flash", "chat-completions", 1000000, 1000000, 131072, 0.15, 0.5, "TRIV-"],
  ["gpt-5.6-luna", "GPT-5.6 Luna", "responses", 1050000, 922000, 128000, 0.2, 1.2, "TRI--"],
  ["gpt-6-luna", "GPT-6 Luna", "responses", 1050000, 922000, 128000, 0.1, 0.5, "TRI--"],
  ["claude-haiku-5-5", "Claude Haiku 5.5", "messages", 1000000, 1000000, 128000, 0.1, 0.5, "TRI--"],
  ["hy3", "Hy3", "chat-completions", 256000, 192000, 128000, 0.14, 0.58, "TR---"],
  ["kimi-k3", "Kimi K3", "chat-completions", 1048576, 1048576, 1048576, 3, 15, "TRIV-"],
  ["mimo-v2.6-flash", "MiMo-V2.6-Flash", "chat-completions", 1048576, 1048576, 131072, 0.14, 0.28, "TRIVA"],
  ["mimo-v2.6-pro", "MiMo-V2.6-Pro", "chat-completions", 1048576, 1048576, 131072, 0.435, 0.87, "TRIVA"],
  ["minimax-m3", "MiniMax-M3", "messages", 1000000, 1000000, 131072, 0.3, 1.2, "TRIV-"],
  ["minimax-m3.1-flash", "MiniMax M3.1 Flash", "chat-completions", 1000000, 1000000, 524288, 0.15, 0.6, "TRIV-"],
  ["qwen3.8-max", "Qwen3.8 Max", "messages", 1000000, 1000000, 131072, 2, 6, "TRIV-"],
  ["qwen3.8-flash", "Qwen3.8 Flash", "messages", 1000000, 1000000, 131072, 0.15, 0.47, "TRIV-"],
  ["qwen3.7-plus", "Qwen3.7 Plus", "messages", 1000000, 1000000, 65536, 0.4, 1.6, "TRIV-"],
  ["kimi-k3.1-pro", "Kimi K3.1 Pro", "chat-completions", 1048576, 1048576, 1048576, 2, 10, "TRIV-"],
  ["iceman-contributor-free", "Iceman Contributor Free", "chat-completions", 262144, 262144, 131072, 0, 0, "TR---"],
  ["gemini-4-argon", "Gemini 4 Argon", "interactions", 1048576, 1048576, 65536, 4, 20, "TRIVA"],
  ["hy4", "Hy4", "chat-completions", 1048576, 983040, 65536, 0.834, 2.501, "TRI--"],
  ["qwen4-max", "Qwen4 Max", "messages", 1000000, 1000000, 262144, 1.5, 4.5, "TRIV-"],
  ["longcat-2.5", "LongCat-2.5", "chat-completions", 1000000, 1000000, 262144, 0.3, 1.2, "TRI--"],
  ["step-5", "Step 5", "chat-completions", 1000000, 1000000, 65536, 1, 2.7, "TRIV-"],
  ["hy4-flash", "Hy4 flash", "chat-completions", 1048576, 983040, 65536, 0.07, 0.281, "TRI--"],
  ["beam-contributor", "Beam Contributor", "chat-completions", 1048576, 1048576, 131072, 0, 0, "TR---"],
  ["glm-5.4", "GLM-5.4", "chat-completions", 1000000, 1000000, 131072, 1.4, 4.4, "TRI--"],
  ["minimax-m4", "MiniMax M4", "chat-completions", 1000000, 1000000, 262144, 0.8, 3.1, "TRI--"],
  ["subq-savant-1.4-free", "SubQ Savant 1.4 Free", "responses", 4194304, 4194304, 4194304, 0, 0, "TRI--"],
]

export const OPENCODE_GO_MODELS: OpenCodeGoModelConfig[] = SNAPSHOT.map(
  ([id, name, apiFormat, contextLength, inputLength, maxOutputTokens, inputPricePerMillion, outputPricePerMillion, flags]) => ({
    id,
    name,
    apiFormat,
    contextLength,
    inputLength,
    maxOutputTokens,
    inputPricePerMillion,
    outputPricePerMillion,
    capabilities: {
      tools: flags.includes("T"),
      image: flags.includes("I"),
      video: flags.includes("V"),
      reasoning: flags.includes("R"),
      audio: flags.includes("A"),
      cloud: true,
    },
  }),
)

// Latest successful live fetch for this process; preferred over the snapshot.
let liveModels: OpenCodeGoModelConfig[] | null = null

export function getOpenCodeGoModels(): OpenCodeGoModelConfig[] {
  return liveModels ?? OPENCODE_GO_MODELS
}

/** Live list from the Go endpoint. A success also becomes `getOpenCodeGoModels()`. Never throws. */
export async function fetchOpenCodeGoModels(apiKey = process.env.OPENCODE_API_KEY ?? process.env.OPENCODE_GO_API_KEY): Promise<OpenCodeLiveResult> {
  const result = await fetchOpenCodeLiveModels({ url: OPENCODE_GO_MODELS_URL, apiKey, label: "OpenCode Go" })
  if (result.models) liveModels = result.models
  return result
}

export function transformOpenCodeGoModels(models: OpenCodeGoModelConfig[]): TransformedOpenCodeModel[] {
  return transformOpenCodeLiveModels("opencode-go", models)
}
