/** When a session used its tools: the times alone, so a page can show that it is at work and how fast, and nothing of what it does. */

/** Long enough for a page that looks every 10 seconds and shows the last ones a little late. */
export const STROKES_MS = 60_000
const MAX_STROKES = 40

/** The latest times, oldest first, each once. */
export function recentStrokes(times: Iterable<number | undefined>, now: number): number[] {
  const recent = new Set<number>()
  for (const at of times) if (at !== undefined && at <= now && now - at < STROKES_MS) recent.add(at)
  return [...recent].sort((a, b) => a - b).slice(-MAX_STROKES)
}
