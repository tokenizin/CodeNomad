/**
 * Asks a running agent has made of a person and is still waiting on: a permission to run a tool, or a question.
 * The run stream reports them; a reply, or the end of the run, clears them. Kept in memory: a restart ends the run
 * anyway, so nothing is waiting after it.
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

  open(sessionKey: string, requestId: string, kind: PendingAskKind, now = Date.now()): void {
    this.asks.set(`${sessionKey}\u0000${requestId}`, { sessionKey, requestId, kind, since: now })
  }

  /** Clears one ask once the person has answered it. */
  close(sessionKey: string, requestId: string): void {
    this.asks.delete(`${sessionKey}\u0000${requestId}`)
  }

  /** Clears every ask of a session, when its run has ended. */
  closeSession(sessionKey: string): void {
    for (const ask of [...this.asks.values()]) if (ask.sessionKey === sessionKey) this.close(sessionKey, ask.requestId)
  }

  /** Oldest first, so the longest wait is at the top. */
  list(): PendingAsk[] {
    return [...this.asks.values()].sort((a, b) => a.since - b.since)
  }

  /** The hook for the run stream: opens an ask, or ends a session's asks when its run finishes or fails. */
  track(sessionKey: string, event: AskEvent, now = Date.now()): void {
    if ((event.type === "permission" || event.type === "question") && typeof event.id === "string" && event.id) {
      this.open(sessionKey, event.id, event.type, now)
    } else if (event.type === "final" || event.type === "error" || event.type === "exit") {
      this.closeSession(sessionKey)
    }
  }
}

export const pendingAsks = new PendingAsks()
