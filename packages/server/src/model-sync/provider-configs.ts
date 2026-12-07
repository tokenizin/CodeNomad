import type { ProviderConfig } from "./sync-types"

// Provider configurations - in production these would come from config
export const PROVIDER_CONFIGS: ProviderConfig[] = [
  { id: "openrouter", name: "OpenRouter", enabled: true },
  { id: "anthropic", name: "Anthropic", enabled: true },
  { id: "google", name: "Google Gemini", enabled: true },
  { id: "openai", name: "OpenAI", enabled: true },
  { id: "nvidia", name: "NVIDIA NIM", enabled: true },
  { id: "nous", name: "Nous Research", enabled: true },
  { id: "opencode-go", name: "OpenCode Go", enabled: true },
  { id: "openrouter-fallback", name: "OpenRouter Fallback", enabled: true },
  { id: "ornith", name: "Ornith", enabled: true },
  { id: "mlx", name: "MLX Local", enabled: true },
  { id: "mlx-deepseek", name: "MLX DeepSeek", enabled: true },
  { id: "ollama", name: "Ollama Local", enabled: true },
  { id: "ollama-cloud", name: "Ollama Cloud", enabled: true },
  { id: "cloudflare-ai-gateway", name: "Cloudflare AI Gateway", enabled: true },
  { id: "cloudflare-workers-ai", name: "Cloudflare Workers AI", enabled: true },
  { id: "deepinfra", name: "DeepInfra", enabled: true },
  { id: "groq", name: "Groq", enabled: true },
  { id: "longcat", name: "LongCat", enabled: true },
  { id: "vercel", name: "Vercel AI Gateway", enabled: true },
  { id: "xai", name: "xAI (Grok)", enabled: true },
  // SCR-2026-12-05-001: OpenCode-hosted inference (`source:"api"`). Catalog is
  // the model list; live /models is an availability probe only (TECH_NOTES §2 Q1).
  { id: "opencode", name: "OpenCode", enabled: true },
]

export function getProviderConfigs(): ProviderConfig[] {
  return PROVIDER_CONFIGS
}

/**
 * Env-var names that hold each provider's API key. Providers whose key follows
 * the `${ID_UPPER}_API_KEY` convention are omitted — the fallback below covers
 * them. Only providers whose env var deviates from the convention are listed
 * explicitly (verified against the provider implementations).
 */
const PROVIDER_API_KEY_ENV: Record<string, string> = {
  opencode: "OPENCODE_API_KEY",
  vercel: "AI_GATEWAY_API_KEY",
}

/**
 * Resolve an API key for a provider from (1) the provider config's `apiKey`
 * field, then (2) a known env-var name, then (3) the conventional
 * `${PROVIDER_ID_UPPER}_API_KEY` env var. Returns `undefined` when no key is
 * resolvable — callers (the relaxed skip rule in `persistSyncedModelsToConfig`)
 * treat that as "skip this provider" so we never inject a half-specified entry
 * (TECH_NOTES §2 Q2).
 */
export function resolveProviderApiKey(providerId: string): string | undefined {
  const config = PROVIDER_CONFIGS.find((c) => c.id === providerId)
  if (config?.apiKey) return config.apiKey
  const envVar =
    PROVIDER_API_KEY_ENV[providerId] ??
    `${providerId.toUpperCase().replace(/-/g, "_")}_API_KEY`
  return process.env[envVar]
}
