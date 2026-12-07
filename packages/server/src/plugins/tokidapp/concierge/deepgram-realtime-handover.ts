/** Patterns that indicate the user wants to hand off to another agent. */
const HANDOVER_PATTERNS = [
  /hand\s+(?:over|off|to)\s+(?:the\s+)?(.+?)(?:\s+agent)?$/i,
  /(?:transfer|delegate)\s+(?:to|the)\s+(.+?)(?:\s+agent)?$/i,
  /(?:speak|talk)\s+with\s+(?:the\s+)?(.+?)(?:\s+agent)?$/i,
  /(?:connect|route)\s+(?:me\s+)?(?:to\s+)?(?:the\s+)?(.+?)(?:\s+agent)?$/i,
]

interface HandoverDetection {
  isHandover: boolean
  targetAgent?: string
  originalText: string
}

export function detectHandover(text: string): HandoverDetection {
  const trimmed = text.trim()
  for (const pattern of HANDOVER_PATTERNS) {
    const match = trimmed.match(pattern)
    if (match?.[1]) {
      return {
        isHandover: true,
        targetAgent: match[1].trim(),
        originalText: trimmed,
      }
    }
  }
  return { isHandover: false, originalText: trimmed }
}

// ── Session Types ──────────────────────────────────────────────
