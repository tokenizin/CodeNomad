/**
 * Asks OpenCode agents are waiting on a person for: a permission, or a question. Same idea as the local engine's
 * PendingAsks, but fed from outside: the instance event stream opens and closes them at once and covers every
 * worktree, and each poll corrects what the stream missed. Only the kind and the time are kept, never the request.
 */
import type { WorkspaceEventPayload } from "../api-types.js"
import type { PendingAskKind } from "../local-engine/pending-asks.js"

export interface OpenCodeAsk {
  workspaceId: string
  sessionId: string
  requestId: string
  kind: PendingAskKind
  since: number
  /** The API that made the request, and takes the answer. */
  api: "legacy" | "v2"
}

/** What one poll of an instance saw, over every folder it asked about. */
export interface OpenCodeAskPoll {
  /** `revision()` read before the poll started. */
  revision: number
  permissions: AskRow[]
  questions: AskRow[]
  /** Sessions with a run going. */
  busy: ReadonlySet<string>
  /** Sessions whose run state this poll knows: only their asks can be dropped. */
  covered: ReadonlySet<string>
}

export interface AskRow {
  id?: string
  sessionID?: string
}

const OPENED = /^(permission|question)\.(?:v2\.)?(?:asked|updated)$/
const CLOSED = /^(?:permission|question)\.(?:v2\.)?(?:replied|rejected)$/

export class OpenCodeAsks {
  private readonly asks = new Map<string, OpenCodeAsk>()
  private readonly revisions = new Map<string, number>()

  /** Goes up whenever the stream changes a workspace's asks, so a poll that started earlier can tell it is out of date. */
  revision(workspaceId: string): number {
    return this.revisions.get(workspaceId) ?? 0
  }

  /** Oldest first. */
  list(): OpenCodeAsk[] {
    return [...this.asks.values()].sort((a, b) => a.since - b.since)
  }

  sessionIds(workspaceId: string): Set<string> {
    return new Set(this.of(workspaceId).map((ask) => ask.sessionId))
  }

  /** Follows the server's event bus. Returns whether the list changed. */
  track(event: WorkspaceEventPayload, now = Date.now()): boolean {
    if (event.type === "workspace.stopped") return this.drop(event.workspaceId, () => true)
    if (event.type === "workspace.error") return this.drop(event.workspace.id, () => true)
    if (event.type !== "instance.event") return false

    const { type } = event.event
    const properties = (event.event.properties ?? {}) as Record<string, unknown>
    const sessionId = properties.sessionID
    const opened = OPENED.exec(type)
    if (opened) return this.open(event.instanceId, opened[1] as PendingAskKind, properties as AskRow, now, type.includes(".v2.") ? "v2" : "legacy")
    if (CLOSED.test(type)) {
      const requestId = properties.requestID ?? properties.permissionID
      return this.drop(event.instanceId, (ask) => ask.requestId === requestId)
    }
    // A stopped run answers nothing: there is no "replied". The session goes idle, or, for a sub-agent, nothing is sent
    // and the next poll clears it.
    const idle = type === "session.idle" || (type === "session.status" && (properties.status as { type?: string } | undefined)?.type === "idle")
    if (idle) return this.drop(event.instanceId, (ask) => ask.sessionId === sessionId)
    if (type === "session.deleted") {
      const deletedId = sessionId ?? (properties.info as { id?: string } | undefined)?.id
      return this.drop(event.instanceId, (ask) => ask.sessionId === deletedId)
    }
    return false
  }

  /**
   * Corrects a workspace's asks from a poll. A listed request counts only while its session is busy: OpenCode goes on
   * listing the requests of runs that were stopped.
   */
  reconcile(workspaceId: string, poll: OpenCodeAskPoll, now = Date.now()): void {
    if (poll.revision !== this.revision(workspaceId)) return
    this.drop(workspaceId, (ask) => poll.covered.has(ask.sessionId) && !poll.busy.has(ask.sessionId))
    for (const [kind, rows] of [["permission", poll.permissions], ["question", poll.questions]] as const) {
      for (const row of rows) {
        if (row.sessionID && poll.busy.has(row.sessionID)) this.open(workspaceId, kind, row, now, "legacy")
      }
    }
  }

  /** Clears one ask once it has been answered here; the stream says so too, a moment later. */
  close(workspaceId: string, requestId: string): void {
    this.drop(workspaceId, (ask) => ask.requestId === requestId)
  }

  private of(workspaceId: string): OpenCodeAsk[] {
    return [...this.asks.values()].filter((ask) => ask.workspaceId === workspaceId)
  }

  private open(workspaceId: string, kind: PendingAskKind, row: AskRow, now: number, api: OpenCodeAsk["api"]): boolean {
    if (typeof row.id !== "string" || typeof row.sessionID !== "string") return false
    const key = `${workspaceId}\u0000${row.id}`
    if (this.asks.has(key)) return false
    this.asks.set(key, { workspaceId, sessionId: row.sessionID, requestId: row.id, kind, since: now, api })
    this.touch(workspaceId)
    return true
  }

  private drop(workspaceId: string, matches: (ask: OpenCodeAsk) => boolean): boolean {
    const gone = this.of(workspaceId).filter(matches)
    for (const ask of gone) this.asks.delete(`${workspaceId}\u0000${ask.requestId}`)
    if (gone.length > 0) this.touch(workspaceId)
    return gone.length > 0
  }

  private touch(workspaceId: string): void {
    this.revisions.set(workspaceId, this.revision(workspaceId) + 1)
  }
}
