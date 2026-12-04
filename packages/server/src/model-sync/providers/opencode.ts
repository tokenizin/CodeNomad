import {
  getCatalogProviderModels,
  probeOpenAICompatibleModels,
  transformCatalogModels,
  type CatalogModel,
  type LiveProbeResult,
  type TransformedCatalogModel,
} from "./catalog"

/**
 * OpenCode — the OpenCode-hosted inference provider (`source:"api"`).
 *
 * SCR-2026-12-05-001 added `opencode` to `PROVIDER_CONFIGS` so model-sync caches
 * status/availability for its models, giving the Model Status table parity with
 * other hosted providers. The model list, limits, cost and capabilities come
 * from the models.dev catalog (`~/.cache/opencode/models.json`, provider key
 * `opencode`); the live `GET /inference/openai/v1/models` endpoint is an
 * availability probe only — it returns ids without limits/cost/capabilities, so
 * the catalog stays authoritative (TECH_NOTES §2 Q1, R5).
 *
 * Live-fetch provider: `GET https://opencode.ai/inference/openai/v1/models`
 * (Bearer `OPENCODE_API_KEY`). A missing/expired key is reported, never thrown
 * — the sync degrades to catalog-only rather than aborting.
 */

export type OpencodeModelConfig = CatalogModel

export const OPENCODE_PROVIDER_ID = "opencode"
export const OPENCODE_MODELS_URL = "https://opencode.ai/inference/openai/v1/models"

export function getOpencodeModels(): OpencodeModelConfig[] {
  return getCatalogProviderModels(OPENCODE_PROVIDER_ID)
}

export function transformOpencodeModels(models: OpencodeModelConfig[]): TransformedCatalogModel[] {
  return transformCatalogModels(OPENCODE_PROVIDER_ID, models)
}

export function probeOpencodeModels(apiKey = process.env.OPENCODE_API_KEY): Promise<LiveProbeResult> {
  return probeOpenAICompatibleModels({ url: OPENCODE_MODELS_URL, apiKey, label: "OpenCode" })
}
