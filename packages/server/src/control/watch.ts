/** Looks at the work every few minutes, also while no page is open, and raises what went wrong since. */
import type { MonitorAlert } from "../monitor/types.js"
import type { WorkFlag, WorkItem, WorkMapPayload } from "./types.js"

const EVERY_MS = 2 * 60_000
/** What a person is told about. `needsYou` has the inbox, and `waitingOn` is no fault. */
const ALERTS: Partial<Record<WorkFlag, { title: string; message: string }>> = {
  failed: { title: "Work failed", message: "It stopped with an error, or its sub-agent did not come back." },
  blocked: { title: "Work is blocked", message: "Its task was marked as blocked." },
  drift: { title: "Work leaves its goal", message: "What is being done is not what was asked for." },
  overlap: { title: "Two pieces of work change the same files", message: "One may undo the other, or they will need a merge." },
  outOfOrder: { title: "Work went ahead too early", message: "Something it depends on is not done." },
  slow: { title: "Work went silent", message: "It is running, but nothing has moved for over 10 minutes." },
  stale: { title: "Work was left unfinished", message: "It was begun, and nothing has moved for over two days." },
  late: { title: "Work takes too long", message: "It takes more than twice as long as tasks of its size did." },
  unmerged: { title: "Marked done, but not merged", message: "Some of its files are not in the main branch." },
  noEvidence: { title: "Marked done without evidence", message: "No evidence was left for it." },
}

interface Finding {
  key: string
  code: string
  title: string
  message: string
  subject: string
  severity: MonitorAlert["severity"]
}

export function findingsOf(map: Pick<WorkMapPayload, "items" | "models">): Finding[] {
  const findings = map.items.flatMap((item: WorkItem) =>
    item.flags.flatMap((flag): Finding[] => {
      const alert = ALERTS[flag]
      return alert ? [{ key: `${flag}:${item.id}`, code: `CONTROL_${flag.toUpperCase()}`, title: alert.title, message: `${item.title} (${item.project}): ${alert.message}`, subject: item.title, severity: "warning" }] : []
    }),
  )
  for (const { model, queued } of map.models) {
    const running = map.items.filter((item) => item.model === model && item.running && item.tool !== "nomadworks")
    // One silent session may be thinking. All of them at once is the model.
    if (running.length > 1 && running.every((item) => item.flags.includes("slow"))) {
      findings.push({ key: `outage:${model}`, code: "CONTROL_OUTAGE", title: "A model may be down", message: `All ${running.length} sessions on ${model} went silent.`, subject: model, severity: "error" })
    }
    if (queued) findings.push({ key: `queued:${model}`, code: "CONTROL_QUEUED", title: "A model is overloaded", message: `Requests to ${model} are being held back.`, subject: model, severity: "warning" })
  }
  return findings
}

export class ControlWatch {
  /** Findings by key, with how many looks in a row saw them. Null before the first look. */
  private seen: Map<string, number> | null = null
  private raised = new Map<string, MonitorAlert>()
  private timer?: ReturnType<typeof setInterval>
  private looking = false

  constructor(private readonly deps: { read: () => Promise<WorkMapPayload>; after?: (map: WorkMapPayload) => Promise<void>; onError?: (error: unknown) => void }) {}

  start(): void {
    this.timer ??= setInterval(() => void this.look(), EVERY_MS)
    this.timer.unref?.()
    void this.look()
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  alerts(): MonitorAlert[] {
    return [...this.raised.values()]
  }

  async look(): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      const map = await this.deps.read()
      this.take(findingsOf(map), map.updatedAt)
      await this.deps.after?.(map)
    } catch (error) {
      this.deps.onError?.(error)
    } finally {
      this.looking = false
    }
  }

  /** What was there at the start is on the page, not news. Later findings count once two looks in a row see them. */
  take(findings: Finding[], now: number): void {
    const before = this.seen
    this.seen = new Map(findings.map(({ key }) => [key, before ? (before.get(key) ?? 0) + 1 : Infinity]))
    const raised = new Map<string, MonitorAlert>()
    for (const { key, code, title, message, subject, severity } of findings) {
      const known = this.raised.get(key)
      if (known || this.seen.get(key) === 2) raised.set(key, { id: `control:${key}`, severity, code, title, message, subject, at: known?.at ?? now })
    }
    this.raised = raised
  }
}
