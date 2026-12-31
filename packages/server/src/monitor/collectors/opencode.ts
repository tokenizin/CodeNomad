import type { WorkspaceDescriptor } from "../../api-types.js"
import type { ChannelConversation, ChannelMessage, ChannelStatusRow, MonitorAlert } from "../types.js"
import type { AskRow, OpenCodeAsks } from "../opencode-asks.js"
import { iso, textMessages, type CollectorResult } from "./shared.js"

const MAX_SESSIONS_PER_WORKSPACE = 15
const MAX_SESSIONS = 50
const FETCH_TIMEOUT_MS = 4000
const RECENT_MS = 10 * 60_000
const MAX_FOLDERS = 8

export interface OpenCodeCollectorDeps {
  listWorkspaces: () => WorkspaceDescriptor[]
  getPort: (workspaceId: string) => number | undefined
  getAuthorization: (workspaceId: string) => string | undefined
  fetchImpl?: typeof fetch
}

interface OpenCodeSession {
  id: string
  title?: string
  directory?: string
  parentID?: string
  time?: { created?: number; updated?: number }
}

interface OpenCodeMessage {
  info?: { id?: string; role?: string; time?: { created?: number } }
  parts?: Array<{ type?: string; text?: string; synthetic?: boolean }>
}

/** One request to an instance, signed in. Null when the instance is not running. */
export async function openCodeFetch(
  deps: OpenCodeCollectorDeps,
  workspaceId: string,
  pathname: string,
  options: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<Response | null> {
  const port = deps.getPort(workspaceId)
  if (!port) return null
  const headers: Record<string, string> = { accept: "application/json" }
  const authorization = deps.getAuthorization(workspaceId)
  if (authorization) headers.authorization = authorization
  if (options.body !== undefined) headers["content-type"] = "application/json"
  return (deps.fetchImpl ?? fetch)(`http://127.0.0.1:${port}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS),
  })
}

async function instanceJson<T>(deps: OpenCodeCollectorDeps, workspaceId: string, pathname: string): Promise<T | null> {
  try {
    const res = await openCodeFetch(deps, workspaceId, pathname)
    return res?.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

export function summarizeOpenCode(workspaces: WorkspaceDescriptor[]): { channel: ChannelStatusRow; alerts: MonitorAlert[] } {
  const ready = workspaces.filter((workspace) => workspace.status === "ready")
  const errored = workspaces.filter((workspace) => workspace.status === "error")
  const now = Date.now()

  const alerts: MonitorAlert[] = errored.map((workspace) => ({
    id: `opencode-error-${workspace.id}`,
    severity: "warning" as const,
    code: "CHANNEL_OPENCODE_WORKSPACE_ERROR",
    title: "OpenCode instance failed",
    message: `${workspace.name || workspace.path}: ${workspace.error ?? "instance reported an error"}`,
    at: now,
    source: "opencode" as const,
  }))

  let health: ChannelStatusRow["health"]
  let detail: string
  if (workspaces.length === 0) {
    health = "unknown"
    detail = "No workspaces open"
  } else if (errored.length > 0) {
    health = ready.length > 0 ? "degraded" : "down"
    detail = `${ready.length} ready · ${errored.length} failed · ${workspaces.length} open`
  } else if (ready.length === 0) {
    health = "degraded"
    detail = `${workspaces.length} starting or stopped`
  } else {
    health = "up"
    detail = `${ready.length} instance${ready.length === 1 ? "" : "s"} ready`
  }

  return {
    channel: {
      id: "opencode:instances",
      source: "opencode",
      label: "OpenCode (instances)",
      health,
      detail,
      metadata: { workspaces: workspaces.length, ready: ready.length, errored: errored.length },
    },
    alerts,
  }
}

/**
 * The rows of one workspace: its latest top-level sessions, plus every sub-agent that is running or waiting for a
 * person, with the sessions above it. Finished sub-agents are left out.
 */
export function normalizeOpenCodeSessions(
  workspace: WorkspaceDescriptor,
  sessions: OpenCodeSession[],
  live: { busy?: ReadonlySet<string>; waiting?: ReadonlySet<string> } = {},
): ChannelConversation[] {
  const byId = new Map(sessions.filter((session) => session?.id).map((session) => [session.id, session]))
  const updated = (session: OpenCodeSession) => session.time?.updated ?? session.time?.created ?? 0
  const kept = new Set(
    [...byId.values()]
      .filter((session) => !session.parentID)
      .sort((a, b) => updated(b) - updated(a))
      .slice(0, MAX_SESSIONS_PER_WORKSPACE)
      .map((session) => session.id),
  )
  for (const id of [...(live.busy ?? []), ...(live.waiting ?? [])]) {
    for (let session = byId.get(id); session && !kept.has(session.id); session = byId.get(session.parentID ?? "")) {
      kept.add(session.id)
    }
  }

  const rowId = (id: string) => `opencode:${workspace.id}:${id}`
  return [...kept]
    .map((id) => byId.get(id) as OpenCodeSession)
    .sort((a, b) => updated(b) - updated(a))
    .map((session) => ({
      id: rowId(session.id),
      source: "opencode" as const,
      channel: workspace.id,
      peerId: session.id,
      ...(session.parentID && kept.has(session.parentID) ? { parentId: rowId(session.parentID) } : {}),
      title: session.title?.trim() || session.id,
      preview: workspace.name || session.directory || workspace.path,
      status: live.busy?.has(session.id) ? "running" : null,
      lastMessageAt: iso(updated(session)),
      updatedAt: iso(updated(session)),
    }))
}

/** Reads one instance: its sessions, what is running, and the requests that wait for a person. */
async function collectWorkspace(
  deps: OpenCodeCollectorDeps,
  workspace: WorkspaceDescriptor,
  asks: OpenCodeAsks | undefined,
): Promise<ChannelConversation[]> {
  const revision = asks?.revision(workspace.id) ?? 0
  const listed = await instanceJson<OpenCodeSession[]>(deps, workspace.id, "/session")
  if (!Array.isArray(listed)) return []
  const sessions = new Map(listed.filter((session) => session?.id).map((session) => [session.id, session]))
  /** Sessions too old, or too new, for the list are read one by one, with the ones above them. */
  const load = async (id: string | undefined): Promise<void> => {
    if (!id) return
    if (!sessions.has(id)) {
      const session = await instanceJson<OpenCodeSession>(deps, workspace.id, `/session/${encodeURIComponent(id)}`)
      if (session?.id !== id) return
      sessions.set(id, session)
    }
    const parentId = sessions.get(id)?.parentID
    if (parentId && !sessions.has(parentId)) await load(parentId)
  }
  const waitingBefore = [...(asks?.sessionIds(workspace.id) ?? [])]
  await Promise.all(waitingBefore.map(load))

  // Run state and requests belong to one folder each. Asking about a folder starts OpenCode in it, so only folders where
  // something is going on are asked: those of waiting sessions and of sessions that changed lately.
  const active = [
    ...waitingBefore.map((id) => sessions.get(id)),
    ...[...sessions.values()].filter((session) => (session.time?.updated ?? 0) > Date.now() - RECENT_MS),
  ]
  const folders = new Set(active.map((session) => session?.directory).filter((folder): folder is string => Boolean(folder)))
  folders.delete(workspace.path)
  const scopes = [workspace.path, ...[...folders].slice(0, MAX_FOLDERS)]
  const polled = await Promise.all(
    scopes.map(async (folder) => {
      const query = folder === workspace.path ? "" : `?directory=${encodeURIComponent(folder)}`
      const [status, permissions, questions] = await Promise.all([
        instanceJson<Record<string, { type?: string }>>(deps, workspace.id, `/session/status${query}`),
        instanceJson<AskRow[]>(deps, workspace.id, `/permission${query}`),
        instanceJson<AskRow[]>(deps, workspace.id, `/question${query}`),
      ])
      return { folder, status, permissions, questions }
    }),
  )

  const known = polled.filter((scope) => scope.status !== null)
  const busy = new Set(
    known.flatMap((scope) => Object.entries(scope.status ?? {}).filter(([, state]) => state?.type !== "idle").map(([id]) => id)),
  )
  const rows = (lists: Array<AskRow[] | null>) => lists.flatMap((list) => (Array.isArray(list) ? list : []))
  asks?.reconcile(workspace.id, {
    revision,
    permissions: rows(known.map((scope) => scope.permissions)),
    questions: rows(known.map((scope) => scope.questions)),
    busy,
    covered: new Set(
      [...sessions.values()].filter((session) => known.some((scope) => scope.folder === session.directory)).map((session) => session.id),
    ),
  })

  const waiting = asks?.sessionIds(workspace.id) ?? new Set<string>()
  await Promise.all([...busy, ...waiting].map(load))
  return normalizeOpenCodeSessions(workspace, [...sessions.values()], { busy, waiting })
}

export async function collectOpenCodeMonitor(deps: OpenCodeCollectorDeps, asks?: OpenCodeAsks): Promise<CollectorResult> {
  const workspaces = deps.listWorkspaces()
  const { channel, alerts } = summarizeOpenCode(workspaces)

  const ready = workspaces.filter((workspace) => workspace.status === "ready")
  const rows = (await Promise.all(ready.map((workspace) => collectWorkspace(deps, workspace, asks)))).flat()

  // Rows with something going on, and the sessions above them, are never the ones cut.
  const parents = new Set(rows.map((row) => row.parentId))
  const waiting = new Set((asks?.list() ?? []).map((ask) => ask.sessionId))
  const live = (row: ChannelConversation) => row.status !== null || waiting.has(row.peerId) || parents.has(row.id)
  const time = (row: ChannelConversation) => Date.parse(row.updatedAt ?? "") || 0
  const conversations = [...rows]
    .sort((a, b) => Number(live(b)) - Number(live(a)) || time(b) - time(a))
    .slice(0, MAX_SESSIONS)
    .sort((a, b) => time(b) - time(a))

  return {
    channels: [{ ...channel, lastMessageAt: conversations[0]?.lastMessageAt ?? null }],
    conversations,
    alerts,
  }
}

export async function fetchOpenCodeThread(
  deps: OpenCodeCollectorDeps,
  workspaceId: string,
  sessionId: string,
): Promise<ChannelMessage[]> {
  const rows = await instanceJson<OpenCodeMessage[]>(
    deps,
    workspaceId,
    `/session/${encodeURIComponent(sessionId)}/message?limit=80`,
  )
  if (!Array.isArray(rows)) return []
  return textMessages(
    rows.slice(-80).map((row, index) => ({
      id: row.info?.id ?? `${sessionId}:${index}`,
      role: row.info?.role === "user" ? ("user" as const) : ("assistant" as const),
      content: (row.parts ?? [])
        .filter((part) => part.type === "text" && !part.synthetic && part.text)
        .map((part) => part.text as string)
        .join("\n\n"),
      at: iso(row.info?.time?.created),
    })),
  )
}
