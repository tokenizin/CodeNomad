/**
 * Lets a page watch a run it did not start.
 *
 * A person's message streams to the tab that sent it. A run the server starts itself — a workflow's
 * notification turn on the Product Manager, or a Workflow Runner's whole run — has nobody on the line,
 * and a page that reloads in the middle of any run has lost its stream. Every run publishes its events
 * here as well; `GET /api/local-engine/attach` replays what it has said so far and then follows it live,
 * so the page shows the turn as it happens instead of finding it saved a few seconds later.
 *
 * A run is kept only while it is going (its events are in the saved history once it ends).
 */

import type { ReplyParts } from "./reply-parts.js"
import type { HistoryMessage } from "./store.js"

/** What an attaching page needs to draw the run before its first event: the message that started it, and the ids the saved history will use. */
export type RunHeader = {
  type: "attach"
  sessionKey: string
  startedAt: number
  user: { id: string; text: string; createdAt: number }
  assistantId: string
  agent?: string
  model?: string
}

/** Called with the session whose run started, moved or ended. */
type ChangeListener = (sessionKey: string, change: "started" | "moved" | "ended") => void

type Listener = (event: object | null) => void

type LiveRun = {
  header: RunHeader
  reply?: Pick<ReplyParts, "parts" | "text">
  events: object[]
  listeners: Set<Listener>
}

export class RunBus {
  private readonly runs = new Map<string, LiveRun>()
  private readonly changeListeners = new Set<ChangeListener>()

  /** Follows every session at once, without the events. Streamed text alone is not told. Returns the way to stop. */
  onChange(listener: ChangeListener): () => void {
    this.changeListeners.add(listener)
    return () => void this.changeListeners.delete(listener)
  }

  /** The two messages of the run going for the session, as they stand; they are saved under the same ids when it ends. */
  live(sessionKey: string): HistoryMessage[] {
    const run = this.runs.get(sessionKey)
    if (!run?.reply) return []
    const { user, assistantId, startedAt } = run.header
    return [
      { id: user.id, role: "user", text: user.text, createdAt: user.createdAt },
      { id: assistantId, role: "assistant", text: run.reply.text(), parts: run.reply.parts, createdAt: startedAt },
    ]
  }

  private changed(sessionKey: string, change: Parameters<ChangeListener>[1]): void {
    for (const listener of this.changeListeners) {
      try {
        listener(sessionKey, change)
      } catch {
        /* a watcher that fails must not stop the run it watches */
      }
    }
  }

  /** The run going for the session, if any. */
  current(sessionKey: string): RunHeader | undefined {
    return this.runs.get(sessionKey)?.header
  }

  /** `reply` is the reply being built, for `live`. */
  start(header: RunHeader, reply?: LiveRun["reply"]): void {
    this.runs.set(header.sessionKey, { header, reply, events: [], listeners: new Set() })
    this.changed(header.sessionKey, "started")
  }

  /** Adds an event to the run; consecutive text deltas are joined so a late page replays a short list. */
  publish(sessionKey: string, event: object): void {
    const run = this.runs.get(sessionKey)
    if (!run) return
    const last = run.events[run.events.length - 1] as { type?: string; text?: string } | undefined
    const next = event as { type?: string; text?: string }
    if (last?.type === "delta" && next.type === "delta" && typeof last.text === "string" && typeof next.text === "string") {
      last.text += next.text
    } else {
      run.events.push({ ...event })
    }
    for (const listener of run.listeners) listener(event)
    if (next.type !== "delta") this.changed(sessionKey, "moved")
  }

  /** The run is over: its listeners are told and it is forgotten. */
  end(sessionKey: string): void {
    const run = this.runs.get(sessionKey)
    if (!run) return
    this.runs.delete(sessionKey)
    for (const listener of run.listeners) listener(null)
    run.listeners.clear()
    this.changed(sessionKey, "ended")
  }

  /**
   * Follows the session's current run: the events so far first, then each new one; `null` when it ends.
   * Returns a function that stops listening, or undefined when no run is going.
   */
  follow(sessionKey: string, listener: Listener): (() => void) | undefined {
    const run = this.runs.get(sessionKey)
    if (!run) return undefined
    // Replay a copy: a listener may take its time while the run goes on.
    for (const event of [...run.events]) listener(event)
    run.listeners.add(listener)
    return () => {
      run.listeners.delete(listener)
    }
  }
}

/** The runs of this server. */
export const runBus = new RunBus()
