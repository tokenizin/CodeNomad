import { randomUUID } from "node:crypto"

// OpenCode Go rejects requests without a session header ("Request is missing
// x-opencode-session and cannot be routed efficiently"). OpenCode sends its
// session id (ses_...); use one id per server process for test calls. OpenCode
// takes the same header, so both OpenCode endpoints get it.
const OPENCODE_TEST_SESSION = `ses_${randomUUID().replace(/-/g, "")}`

export function providerHeaders(providerId: string): Record<string, string> {
  return providerId === "opencode-go" || providerId === "opencode" ? { "x-opencode-session": OPENCODE_TEST_SESSION } : {}
}

export const TEST_PROMPT = "Say 'OK' if you can receive this message."
export const DEFAULT_TIMEOUT = 15_000
/** Room for a short acknowledgment even from models that spend a few tokens thinking first. */
export const TEST_MAX_TOKENS = 64

/** The exact request body sent for OpenAI-compatible / Anthropic chat tests. */
export const TEST_REQUEST_BODY = {
  messages: [{ role: "user", content: TEST_PROMPT }],
  max_tokens: TEST_MAX_TOKENS,
  temperature: 0,
}
