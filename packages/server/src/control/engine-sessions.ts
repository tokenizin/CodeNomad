/** The sessions of CodeNomad's two engines, with the files they changed. */
import type { ChannelConversation } from "../monitor/types.js"
import type { CodeNomadCollectorDeps } from "../monitor/collectors/codenomad.js"
import { instanceJson, type OpenCodeCollectorDeps } from "../monitor/collectors/opencode.js"
import { editedByTool } from "./edited-files.js"
import type { ToolSession } from "./work-map.js"

const MAX_AGE_MS = 7 * 24 * 3_600_000
const MAX_SESSIONS = 40

interface OpenCodeSession {
  id: string
  title?: string
  directory?: string
  parentID?: string
  model?: { id?: string; providerID?: string }
  time?: { created?: number; updated?: number }
}

/** What its tool calls say of a session. */
interface Work {
  files: string[]
  /** When it used a tool. */
  strokes: number[]
}
const NONE: Work = { files: [], strokes: [] }

/** Keeps what was read of a session until it changes. */
export class SessionWork {
  private known = new Map<string, Work & { updated: number }>()
  private used = new Set<string>()

  async of(id: string, updated: number, read: () => Promise<Work | null> | Work): Promise<Work> {
    this.used.add(id)
    const before = this.known.get(id)
    if (before?.updated === updated) return before
    const work = await read()
    if (!work) return before ?? NONE
    this.known.set(id, { ...work, updated })
    return work
  }

  /** Forgets what was not asked for since the last time. */
  tidy(): void {
    this.known = new Map([...this.known].filter(([id]) => this.used.has(id)))
    this.used = new Set()
  }
}

type Rows = ReadonlyMap<string, ChannelConversation>
const stateOf = (rows: Rows, id: string) => {
  const status = rows.get(id)?.status
  return { running: status === "running" || status === "waiting", needsYou: status === "waiting", failed: status === "failed" }
}
const recent = <T,>(rows: T[], updated: (row: T) => number, now: number) =>
  rows.filter((row) => now - updated(row) < MAX_AGE_MS).sort((a, b) => updated(b) - updated(a)).slice(0, MAX_SESSIONS)

export async function openCodeSessions(deps: OpenCodeCollectorDeps, work: SessionWork, rows: Rows, now: number): Promise<ToolSession[]> {
  const ready = deps.listWorkspaces().filter((workspace) => workspace.status === "ready")
  const lists = await Promise.all(
    ready.map(async (workspace) => {
      const all = await instanceJson<OpenCodeSession[]>(deps, workspace.id, "/session")
      const updated = (session: OpenCodeSession) => session.time?.updated ?? 0
      return Promise.all(
        recent(Array.isArray(all) ? all.filter((session) => session?.id) : [], updated, now).map(async (session): Promise<ToolSession | null> => {
          const id = `opencode:${workspace.id}:${session.id}`
          const { files, strokes } = await work.of(id, updated(session), async () => {
            type Message = { parts?: Array<{ type?: string; tool?: string; state?: { status?: string; input?: Record<string, unknown>; time?: { start?: number } } }> }
            const messages = await instanceJson<Message[]>(deps, workspace.id, `/session/${encodeURIComponent(session.id)}/message?limit=300`)
            if (!Array.isArray(messages)) return null
            const calls = messages.flatMap((message) => message.parts ?? []).filter((part) => part.type === "tool")
            const done = calls.filter((part) => part.state?.status === "completed")
            return {
              files: [...new Set(done.flatMap((part) => editedByTool(part.tool, part.state?.input)))],
              strokes: calls.flatMap((part) => part.state?.time?.start ?? []),
            }
          })
          const state = stateOf(rows, id)
          // A sub-agent that is through and changed nothing was a look around for its parent.
          if (session.parentID && !state.running && files.length === 0) return null
          return {
            id,
            tool: "opencode",
            title: session.title?.trim() || session.id,
            folder: session.directory || workspace.path,
            model: session.model?.id,
            ...state,
            edited: files,
            strokes,
            createdAt: session.time?.created,
            updatedAt: updated(session),
            ...(rows.has(id) ? { conversationId: id } : {}),
          }
        }),
      )
    }),
  )
  // Two workspaces in one repository list the same sessions.
  const seen = new Set<string>()
  return lists.flat().filter((session): session is ToolSession => {
    if (!session) return false
    const key = session.id.slice(session.id.lastIndexOf(":") + 1)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export async function localSessions(deps: CodeNomadCollectorDeps, work: SessionWork, rows: Rows, now: number): Promise<ToolSession[]> {
  // Of the sub-agents only those that broke off: nobody else tells that their part of the work was left.
  const all = deps.store.listSessions(undefined, { includeTasks: true }).filter((session) => session.kind !== "task" || session.taskStatus === "failed")
  const sessions = recent(all, (session) => session.updatedAt, now)
  return Promise.all(
    sessions.map(async (session): Promise<ToolSession> => {
      const id = `codenomad:${session.id}`
      const workIn = (messages: ReturnType<typeof deps.store.readHistory>): Work => {
        const calls = messages.flatMap((message) => message.parts ?? []).flatMap((part) => (part.type === "tool" ? [part] : []))
        return {
          files: calls.flatMap((part) => (part.status === "error" ? [] : editedByTool(part.tool, part.input))),
          strokes: calls.flatMap((part) => part.startedAt ?? []),
        }
      }
      const saved = await work.of(id, session.updatedAt, () => workIn(deps.store.readHistory(session.id)))
      const live = workIn(deps.runs?.live(session.id) ?? [])
      return {
        id,
        tool: "codenomad",
        title: session.title?.trim() || session.id,
        folder: session.folder,
        model: session.model?.modelId,
        ...stateOf(rows, id),
        ...(session.kind === "task" ? { failed: true } : {}),
        edited: [...new Set([...saved.files, ...live.files])],
        strokes: [...saved.strokes, ...live.strokes],
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        ...(rows.has(id) ? { conversationId: id } : {}),
        taskHint: session.workflow?.taskPath,
      }
    }),
  )
}
