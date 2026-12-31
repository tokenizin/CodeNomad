import type { RunBus } from "../../local-engine/run-bus.js"
import type { HistoryMessage, LocalSession, LocalEngineStore } from "../../local-engine/store.js"
import type { ChannelConversation, ChannelStatusRow } from "../types.js"
import { clip, iso, type CollectorResult } from "./shared.js"

const MAX_SESSIONS = 30

export interface CodeNomadCollectorDeps {
  store: Pick<LocalEngineStore, "listSessions" | "readHistory">
  /** Keys of sessions with a turn running right now (the local engine's `activeRuns`). */
  isRunning: (sessionId: string) => boolean
  startedAt?: number
  /** The runs going now: their messages so far, and when one moves. */
  runs?: Pick<RunBus, "live" | "onChange">
}

export const sessionStatus = (session: LocalSession | undefined, running: boolean): string | null =>
  running ? "running" : session?.workflow?.status ?? null

export function lastMessagePreview(messages: HistoryMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const preview = clip(messages[i]?.text)
    if (preview) return preview
  }
  return null
}

export function normalizeCodeNomadSessions(
  sessions: LocalSession[],
  deps: Pick<CodeNomadCollectorDeps, "isRunning"> & { preview: (id: string) => string | null },
): ChannelConversation[] {
  return sessions.slice(0, MAX_SESSIONS).map((session) => {
    return {
      id: `codenomad:${session.id}`,
      source: "codenomad" as const,
      channel: "local-engine",
      peerId: session.id,
      title: session.title?.trim() || session.id,
      preview: deps.preview(session.id) ?? session.folder,
      status: sessionStatus(session, deps.isRunning(session.id)),
      lastMessageAt: iso(session.updatedAt),
      updatedAt: iso(session.updatedAt),
    }
  })
}

/** CodeNomad itself: the server is up if this runs; the channel is its local chat engine's sessions. */
export function collectCodeNomadMonitor(deps: CodeNomadCollectorDeps): CollectorResult {
  let sessions: LocalSession[] = []
  let error: string | null = null
  try {
    sessions = deps.store.listSessions(undefined, { includeTasks: false })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  const running = sessions.filter((session) => deps.isRunning(session.id)).length
  const conversations = normalizeCodeNomadSessions(sessions, {
    isRunning: deps.isRunning,
    preview: (id) => {
      try {
        return lastMessagePreview(deps.store.readHistory(id))
      } catch {
        return null
      }
    },
  })

  const channel: ChannelStatusRow = {
    id: "codenomad:server",
    source: "codenomad",
    label: "CodeNomad (local engine)",
    health: error ? "degraded" : "up",
    detail: error ?? `${sessions.length} session${sessions.length === 1 ? "" : "s"}, ${running} running`,
    lastMessageAt: conversations[0]?.lastMessageAt ?? null,
    metadata: { sessions: sessions.length, running },
  }

  return {
    channels: [channel],
    conversations,
    alerts: error
      ? [
          {
            id: "codenomad-store",
            severity: "warning",
            code: "CHANNEL_CODENOMAD_STORE",
            title: "Local engine store unreadable",
            message: error,
            at: Date.now(),
            source: "codenomad",
          },
        ]
      : [],
  }
}
