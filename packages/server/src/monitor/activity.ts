/** What moves in a session between polls: that it starts or stops, and that its thread has something new. */
import type { WorkspaceEventPayload } from "../api-types.js"

export interface Activity {
  conversationId: string
  /** Its new status when it starts or stops (null: nothing going on). Absent: only its thread changed. */
  status?: string | null
}

/** Reads an event of an OpenCode instance. Streamed text is left out: only whole texts and tool calls count. */
export function openCodeActivity(event: WorkspaceEventPayload): Activity | null {
  if (event.type !== "instance.event") return null
  const properties = (event.event.properties ?? {}) as {
    sessionID?: string
    status?: { type?: string }
    info?: { sessionID?: string }
    part?: { sessionID?: string; type?: string; time?: { end?: number } }
  }
  const { part, info, status } = properties
  const activity = (sessionId: string | undefined, extra: Omit<Activity, "conversationId"> = {}): Activity | null =>
    sessionId ? { conversationId: `opencode:${event.instanceId}:${sessionId}`, ...extra } : null
  switch (event.event.type) {
    case "session.idle":
      return activity(properties.sessionID, { status: null })
    case "session.status":
      return activity(properties.sessionID, { status: status?.type === "idle" ? null : "running" })
    case "message.updated":
      return activity(properties.sessionID ?? info?.sessionID)
    case "message.part.updated":
      return part?.type === "tool" || (part?.type === "text" && part.time?.end) ? activity(properties.sessionID ?? part.sessionID) : null
    default:
      return null
  }
}

/** Runs at once for a key, then at most once per `ms` while calls for it keep coming. The last call is never lost. */
export class Throttle {
  private readonly waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; again: boolean }>()

  constructor(private readonly ms: number, private readonly run: (key: string) => void) {}

  call(key: string): void {
    const entry = this.waiting.get(key)
    if (entry) {
      entry.again = true
      return
    }
    const timer = setTimeout(() => {
      const again = this.waiting.get(key)?.again
      this.waiting.delete(key)
      if (again) this.call(key)
    }, this.ms)
    timer.unref?.()
    this.waiting.set(key, { timer, again: false })
    this.run(key)
  }

  stop(): void {
    for (const { timer } of this.waiting.values()) clearTimeout(timer)
    this.waiting.clear()
  }
}
