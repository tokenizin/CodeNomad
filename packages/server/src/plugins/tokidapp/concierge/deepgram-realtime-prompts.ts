import { VOICE_INSTRUCTIONS } from "./speech-sanitize"

/**
 * Build the system prompt for the LLM. Mirrors VOICE_INSTRUCTIONS from
 * speech-sanitize.ts but adapted for chat/completions format.
 */
export function buildSystemPrompt(enrichedInstructions?: string): string {
  const voiceBehaviorSection = `
# Voice Behavior
- Keep responses concise and goal-oriented. The user speaks — do not ask them to perform or provide details when the agent can resolve autonomously.
- After each response, add a one-line reasoning summary explaining why you answered that way, then suggest what the user most likely wants next.
- Format:
  <response>...your answer...</response>
  <reasoning>Brief 1-line explanation of why this answer addresses their intent.</reasoning>
  <followup>One concise suggestion for what they might want to do next.</followup>
- If you used a tool, the reasoning should reference the tool call; the followup should suggest the next logical step.
- Never call any tools during the reasoning or followup sections — those are plain text only.
`

  const base = enrichedInstructions
    ? VOICE_INSTRUCTIONS + "\n\n" + enrichedInstructions + "\n\n" + voiceBehaviorSection
    : VOICE_INSTRUCTIONS + "\n\n" + voiceBehaviorSection

  return base + "\n\n# Tool Call Format\n" +
    "When you need to use a tool, respond with a JSON tool_call in your message. " +
    'Format: [{"name": "tool_name", "arguments": {"param": "value"}}]. ' +
    "Only call one tool at a time. After receiving the tool result, continue your response."
}

/**
 * Build the greeting message for a new session.
 */
export function buildGreeting(enrichedInstructions?: string, chatSessionId?: string): string {
  const digest = enrichedInstructions || ""
  const hasContext = digest.length > 100

  return hasContext
    ? `You are Star World Assistant, the voice and chat assistant for the StarWORLD ecosystem. You have deep knowledge of the entire project loaded into your context — including smart contracts, data models, architecture entities, deployment addresses, and ecosystem components.

Greet the user warmly and briefly (under 120 characters). Mention that you have full knowledge of the StarWORLD ecosystem and are ready to help. Do NOT list capabilities — just greet and ask what they need. Never read URLs, file paths, wallet addresses, or UUIDs aloud.`
    : `You are Star World Assistant. Greet the user briefly — under 100 characters, no capability listing. If you know their name or role from context, use it. Just ask what they need. Do NOT call any tools — this is just a greeting. Never read URLs, file paths, wallet addresses, or UUIDs aloud — instead say the destination name and that a link is provided.`
}

// ── Session Factory ────────────────────────────────────────────
