/**
 * Asks a running agent has made of a person and is still waiting on: a permission to run a tool, or a question.
 * The run stream reports them; a reply, or the end of the run, clears them. Kept in memory: a restart ends the run
 * anyway, so nothing is waiting after it. What is asked is held apart from the list, for `read` alone.
 */

export type PendingAskKind = "permission" | "question"

export interface PendingAsk {
  sessionKey: string
  requestId: string
  kind: PendingAskKind
  since: number
}

/** The run events that open or end an ask. Anything else leaves the list alone. */
export type AskEvent = { type: string; id?: unknown }

export class PendingAsks {
  private readonly asks = new Map<string, PendingAsk>()
  private readonly events = new Map<string, Record<string, unknown>>()
  private readonly listeners = new Set<() => void>()

  /** Calls back whenever an ask opens or closes. Returns the way to stop. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** The event that opened an ask, with what the agent wants. */
  read(sessionKey: string, requestId: string): Record<string, unknown> | undefined {
    return this.events.get(`${sessionKey}\u0000${requestId}`)
  }

  open(sessionKey: string, requestId: string, kind: PendingAskKind, now = Date.now()): void {
    this.asks.set(`${sessionKey}\u0000${requestId}`, { sessionKey, requestId, kind, since: now })
    this.changed()
  }

  /** Clears one ask once the person has answered it. */
  close(sessionKey: string, requestId: string): void {
    const key = `${sessionKey}\u0000${requestId}`
    this.events.delete(key)
    if (this.asks.delete(key)) this.changed()
  }

  /** Clears every ask of a session, when its run has ended. */
  closeSession(sessionKey: string): void {
    for (const ask of [...this.asks.values()]) if (ask.sessionKey === sessionKey) this.close(sessionKey, ask.requestId)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  /** Oldest first, so the longest wait is at the top. */
  list(): PendingAsk[] {
    return [...this.asks.values()].sort((a, b) => a.since - b.since)
  }

  /** The hook for the run stream: opens an ask, or ends a session's asks when its run finishes or fails. */
  track(sessionKey: string, event: AskEvent, now = Date.now()): void {
    if ((event.type === "permission" || event.type === "question") && typeof event.id === "string" && event.id) {
      this.events.set(`${sessionKey}\u0000${event.id}`, { ...event })
      this.open(sessionKey, event.id, event.type, now)
    } else if (event.type === "final" || event.type === "error" || event.type === "exit") {
      this.closeSession(sessionKey)
    }
  }
}

export const pendingAsks = new PendingAsks()
