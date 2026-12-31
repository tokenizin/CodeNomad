import type { MonitorSnapshotPayload } from "@codenomad/api-types"
import { nestRows } from "./monitor-tree.ts"

type Conversation = MonitorSnapshotPayload["conversations"][number]
type Connector = MonitorSnapshotPayload["channels"][number]
export type MonitorHealth = Connector["health"]

/** Channels in the order they are always drawn, so each keeps its place. */
export const MONITOR_SOURCES = ["ultron", "wa", "codenomad", "nomadworks", "opencode"]

/** Every status a channel reports, as one of four states. Most urgent first. */
export const MONITOR_STATES = ["needsYou", "stuck", "working", "quiet"] as const
export type MonitorState = (typeof MONITOR_STATES)[number]

const STATE_OF: Record<string, MonitorState> = {
  waiting: "needsYou",
  needs_review: "needsYou",
  review: "needsYou",
  blocked: "stuck",
  failed: "stuck",
  error: "stuck",
  running: "working",
  in_progress: "working",
}

export interface OverviewRow {
  row: Conversation
  /** Its own state, or `needsYou` when a sub-agent below it needs a person. */
  state: MonitorState
  /** 0 to 100, for sources that report it. */
  progress?: number
  children: string[]
}

export interface OverviewChannel {
  source: string
  health: MonitorHealth
  connectors: Connector[]
  alerts: number
  unread: number
  counts: Record<MonitorState, number>
  /** When the request that has waited longest was made. */
  waitingSince?: string
  /** State of every row, sub-agents included, most urgent first. */
  cells: MonitorState[]
  /** Top-level rows by project, lane or chat type, most urgent first. */
  groups: Array<{ name: string; ids: string[] }>
}

export interface MonitorOverview {
  channels: OverviewChannel[]
  rows: Map<string, OverviewRow>
}

/** A status is a word, with a percentage after it when the source reports progress ("in_progress 40%"). */
export function parseStatus(status?: string | null): { state: MonitorState; progress?: number } {
  const [word = "", percent] = (status ?? "").trim().toLowerCase().split(/\s+/)
  const progress = percent?.endsWith("%") ? Number.parseFloat(percent) : Number.NaN
  return {
    state: STATE_OF[word] ?? "quiet",
    ...(Number.isFinite(progress) ? { progress: Math.min(100, Math.max(0, progress)) } : {}),
  }
}

/** One connection down out of several leaves the channel degraded, not offline. */
export function channelHealth(connectors: ReadonlyArray<Pick<Connector, "health">>): MonitorHealth {
  const seen = new Set(connectors.map((row) => row.health))
  if (seen.size === 1) return connectors[0]!.health
  if (seen.has("up") || seen.has("degraded")) return "degraded"
  return seen.has("down") ? "down" : "unknown"
}

const urgency = (state: MonitorState) => MONITOR_STATES.indexOf(state)
/** An OpenCode channel is a workspace id; its rows carry the project name as their preview. */
const groupName = (row: Conversation) => (row.source === "opencode" && row.preview) || row.channel

/** The snapshot as blocks: channels, the groups in them, and the sessions in those. */
export function buildOverview(snapshot: MonitorSnapshotPayload | null): MonitorOverview {
  const inbox = snapshot?.inbox ?? []
  const waiting = new Set(inbox.map((item) => item.conversationId))
  const listed = snapshot?.conversations ?? []
  const known = new Set(listed.map((row) => row.id))
  // A request can arrive before its session is listed. It must still count.
  const unlisted = [...waiting].filter((id) => !known.has(id)).map((id) => {
    const [source = "", ...rest] = id.split(":")
    return { id, source: source as Conversation["source"], channel: "", peerId: rest.join(":"), title: "" }
  })

  const rows = new Map<string, OverviewRow>()
  const own = new Map<string, MonitorState>()
  const top: string[] = []
  const nested = nestRows<Conversation>([...listed, ...unlisted])
  for (const { row, depth } of nested) {
    const { state, progress } = parseStatus(row.status)
    own.set(row.id, waiting.has(row.id) ? "needsYou" : state)
    rows.set(row.id, { row, state: own.get(row.id)!, children: [], ...(progress === undefined ? {} : { progress }) })
    if (depth === 0) top.push(row.id)
    else rows.get(row.parentId!)!.children.push(row.id)
  }
  // Children come after their parent, so going backwards carries a request all the way up.
  for (const { row, depth } of [...nested].reverse()) {
    if (depth > 0 && rows.get(row.id)!.state === "needsYou") rows.get(row.parentId!)!.state = "needsYou"
  }

  const byUrgency = (ids: string[]) => ids.sort((a, b) => urgency(rows.get(a)!.state) - urgency(rows.get(b)!.state))
  for (const entry of rows.values()) byUrgency(entry.children)

  const connectors = snapshot?.channels ?? []
  const found = new Set<string>([...connectors.map((row) => row.source), ...[...rows.values()].map(({ row }) => row.source)])
  const sources = [...MONITOR_SOURCES.filter((source) => found.delete(source)), ...[...found].sort()]

  const channels = sources.map((source): OverviewChannel => {
    const mine = [...rows.values()].filter(({ row }) => row.source === source)
    const cells = mine.map(({ row }) => own.get(row.id)!).sort((a, b) => urgency(a) - urgency(b))
    const groups = new Map<string, string[]>()
    for (const id of top) {
      const row = rows.get(id)!.row
      if (row.source === source) groups.set(groupName(row), [...(groups.get(groupName(row)) ?? []), id])
    }
    const since = inbox.filter((item) => rows.get(item.conversationId)?.row.source === source).map((item) => item.since).sort()[0]
    const links = connectors.filter((row) => row.source === source)
    return {
      source,
      health: channelHealth(links),
      connectors: links,
      alerts: (snapshot?.alerts ?? []).filter((alert) => alert.source === source).length,
      unread: mine.reduce((sum, { row }) => sum + (row.unreadCount ?? 0), 0),
      counts: Object.fromEntries(MONITOR_STATES.map((state) => [state, cells.filter((cell) => cell === state).length])) as OverviewChannel["counts"],
      ...(since ? { waitingSince: since } : {}),
      cells,
      groups: [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, ids]) => ({ name, ids: byUrgency(ids) })),
    }
  })
  return { channels, rows }
}

/** The rows above one, outermost first. */
export function ancestorsOf(overview: MonitorOverview, id: string): OverviewRow[] {
  const path: OverviewRow[] = []
  for (let up = overview.rows.get(overview.rows.get(id)?.row.parentId ?? ""); up && !path.includes(up); up = overview.rows.get(up.row.parentId ?? "")) {
    path.unshift(up)
  }
  return path
}
