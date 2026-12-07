/**
 * Local remediation text for a model's last test result (pure, no Solid/DOM).
 *
 * The details dialog uses this when the server result is not at hand, so the
 * dialog stays useful after a reload. Keyed by the error class the row falls in.
 */

import { errorTypeOf } from "./error-type"
import { statusKind, type SyncedModelRow } from "./filter-models"

const USAGE_LIMIT = [
  "The daily/weekly/monthly allowance for this key or plan is used up. Wait for the limit to reset, upgrade the plan, or switch to another key or provider.",
]

const DESKTOP_ONLY = [
  "The provider only serves this model through its own desktop app, so it cannot be called from here. Use it in that app, or remove it from the model list.",
]

const BY_STATUS_KIND: Record<string, string[]> = {
  key: [
    "Create or copy an API key in the provider console, then set it via the provider environment variable, provider.<id>.options.apiKey in opencode.json, or `opencode auth login`.",
  ],
  insufficient_funds: [
    "The provider account has no usable credits or quota. Top up or switch to a key with access to this model.",
  ],
  timeout: [
    "The provider did not answer within the timeout. For local providers verify the server is running (e.g. `ollama serve`), then raise the timeout and test again.",
  ],
  other: ["The result was inconclusive. Test again later; check the provider status page for outages."],
  error: ["The provider no longer offers this model or rejects it for this account. It is removed from the model list."],
}

export function localRecommendations(model: Pick<SyncedModelRow, "status" | "errorDetails">): string[] {
  const special = errorTypeOf(model)
  if (special === "usage_limit") return USAGE_LIMIT
  if (special === "desktop_only") return DESKTOP_ONLY
  return BY_STATUS_KIND[statusKind(model)] ?? []
}
