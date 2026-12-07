/**
 * The request the server sends when it tests a model, as shown in the
 * test-details dialog. Mirrors `testModelViaApiFormat` in the server tester:
 * OpenCode serves each model on one API, so the request differs by format.
 */

import type { SyncedModelRow } from "./filter-models"

export const TEST_PROMPT = "Say 'OK' if you can receive this message."
export const TEST_TIMEOUT_MS = 15000
/** Room for a short "OK" even from models that think for a few tokens first. */
export const TEST_MAX_TOKENS = 64

export function testRequestFor(model: Pick<SyncedModelRow, "modelId" | "apiFormat">): Record<string, unknown> {
  const format = model.apiFormat || "chat-completions"
  const base = { method: "POST", prompt: TEST_PROMPT, timeoutMs: TEST_TIMEOUT_MS }
  switch (format) {
    case "messages":
      return {
        endpoint: "/messages",
        ...base,
        body: { model: model.modelId, max_tokens: TEST_MAX_TOKENS, messages: [{ role: "user", content: TEST_PROMPT }] },
      }
    case "responses":
      return {
        endpoint: "/responses",
        ...base,
        body: { model: model.modelId, input: TEST_PROMPT, max_output_tokens: TEST_MAX_TOKENS },
      }
    case "chat-completions":
      return {
        endpoint: "/chat/completions",
        ...base,
        body: { model: model.modelId, messages: [{ role: "user", content: TEST_PROMPT }], max_tokens: TEST_MAX_TOKENS, temperature: 0 },
      }
    default:
      return { api: format, note: `No request is sent: the "${format}" API is not tested yet, so this model stays unverified.` }
  }
}
