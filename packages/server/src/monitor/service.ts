import type { EventBus } from "../events/bus.js"
import type { NotifyRegistry } from "../notify/registry.js"
import type { Logger } from "../logger.js"
import { collectUltronMonitor, fetchUltronThread } from "./collectors/ultron.js"
import { collectWaMonitor, fetchWaThread } from "./collectors/wa.js"
import { collectCodeNomadMonitor, sessionStatus, type CodeNomadCollectorDeps } from "./collectors/codenomad.js"
import { fetchCodeNomadStep, fetchCodeNomadThread } from "./collectors/codenomad-thread.js"
import { collectNomadWorksMonitor, fetchNomadWorksThread } from "./collectors/nomadworks.js"
import { collectOpenCodeMonitor, type OpenCodeCollectorDeps } from "./collectors/opencode.js"
import { fetchOpenCodeStep, fetchOpenCodeThread } from "./collectors/opencode-thread.js"
import { Throttle, openCodeActivity, type Activity } from "./activity.js"
import type { CollectorResult } from "./collectors/shared.js"
import { inboxFrom, openCodeInbox } from "./collectors/inbox.js"
import { OpenCodeAsks } from "./opencode-asks.js"
import { answerRequest, readRequest, type AnswerResult, type LocalAsks, type MonitorAnswer, type RequestDeps } from "./requests.js"
import type { MonitorRequestPayload, MonitorStepPayload } from "../api-types.js"
import type {
  ChannelConversation,
  ChannelMessage,
  InboxItem,
  MonitorAlert,
  MonitorSnapshot,
} from "./types.js"

const DEFAULT_POLL_MS = 30_000

/** How often a busy thread is announced, and how often an unknown session may cause a poll. */
const ACTIVITY_MS = 1000
const REPOLL_MS = 2000

export class ChannelMonitorService {
  private snapshot: MonitorSnapshot = {
    updatedAt: 0,
    channels: [],
    conversations: [],
    alerts: [],
    inbox: [],
  }

  private timer: ReturnType<typeof setInterval> | null = null
  private inFlight: Promise<MonitorSnapshot> | null = null
  private stopListening: (() => void) | null = null
  /** Sessions that started or stopped since the last poll began. */
  private readonly liveStatus = new Map<string, string | null>()
  private readonly activity = new Throttle(ACTIVITY_MS, (conversationId) =>
    this.deps.eventBus.publish({ type: "monitor.activity", conversationId }),
  )
  /** For a session the last poll did not see. A poll already going may have started too early to see it. */
  private readonly rePoll = new Throttle(REPOLL_MS, () => void Promise.resolve(this.inFlight).then(() => this.refresh()))
  private readonly openCodeAsks = new OpenCodeAsks()
  private readonly alertedKeys = new Set<string>()

  constructor(
    private readonly deps: {
      eventBus: EventBus
      notifyRegistry?: NotifyRegistry
      logger?: Logger
      /** Local chat engine sessions (CodeNomad channel). Omitted → channel not collected. */
      codenomad?: CodeNomadCollectorDeps
      /** OpenCode instances behind the workspace manager. Omitted → channel not collected. */
      opencode?: OpenCodeCollectorDeps
      /** NomadWorks task lanes on disk. Defaults on. */
      nomadworks?: boolean
      /** Alerts of other parts of the server, to show and send with the channels' own. */
      moreAlerts?: () => MonitorAlert[]
      /** What local engine agents are waiting on a person for. Omitted → not in the inbox. */
      localAsks?: LocalAsks
    },
  ) {}

  /** The last poll, with the inbox as it is right now: asks open and close between polls. */
  getSnapshot(): MonitorSnapshot {
    return this.withInbox(this.snapshot)
  }

  /** Puts the open asks on a snapshot, and marks the conversations they belong to as waiting. */
  private withInbox(snapshot: MonitorSnapshot): MonitorSnapshot {
    const inbox = this.currentInbox()
    const waiting = new Set(inbox.map((item) => item.conversationId))
    return {
      ...snapshot,
      inbox,
      conversations: snapshot.conversations.map((row) => (waiting.has(row.id) ? { ...row, status: "waiting" } : row)),
    }
  }

  private currentInbox(): InboxItem[] {
    const local = inboxFrom(this.deps.localAsks?.list() ?? [])
    return [...local, ...openCodeInbox(this.openCodeAsks.list())].sort((a, b) => a.since.localeCompare(b.since))
  }

  start() {
    if (this.timer) return
    const pollMs = Number.parseInt(process.env.CHANNEL_MONITOR_POLL_MS || String(DEFAULT_POLL_MS), 10) || DEFAULT_POLL_MS
    const stops = [
      this.deps.eventBus.onEvent((event) => {
        if (this.openCodeAsks.track(event)) this.publishAsks()
        const activity = openCodeActivity(event)
        if (activity) this.noteActivity(activity)
      }),
      this.deps.codenomad?.runs?.onChange((sessionId, change) => {
        const conversationId = `codenomad:${sessionId}`
        if (change === "moved") return this.noteActivity({ conversationId })
        const session = this.deps.codenomad?.store.listSessions(undefined, { includeTasks: false }).find((row) => row.id === sessionId)
        this.noteActivity({ conversationId, status: sessionStatus(session, change === "started") })
      }),
      this.deps.localAsks?.onChange(() => this.publishAsks()),
    ]
    this.stopListening = () => stops.forEach((stop) => stop?.())
    void this.refresh()
    this.timer = setInterval(() => void this.refresh(), pollMs)
    this.deps.logger?.info({ pollMs }, "Channel monitor polling started")
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.stopListening?.()
    this.stopListening = null
    this.activity.stop()
    this.rePoll.stop()
  }

  private requestDeps(): RequestDeps {
    return { local: this.deps.localAsks, opencode: this.deps.opencode, openCodeAsks: this.openCodeAsks }
  }

  readRequest(inboxId: string): Promise<MonitorRequestPayload | null> {
    return readRequest(this.requestDeps(), inboxId)
  }

  async answerRequest(inboxId: string, answer: MonitorAnswer): Promise<AnswerResult> {
    const result = await answerRequest(this.requestDeps(), inboxId, answer)
    if (result === "answered" || result === "gone") this.publishAsks()
    return result
  }

  /** Tells open pages that a thread moved, and shows a session starting or stopping without waiting for the poll. */
  private noteActivity({ conversationId, status }: Activity) {
    this.activity.call(conversationId)
    if (status === undefined) return
    this.liveStatus.set(conversationId, status)
    const row = this.snapshot.conversations.find((candidate) => candidate.id === conversationId)
    if (!this.snapshot.updatedAt || (!row && !status) || (row && (row.status ?? null) === status)) return
    if (!row) return this.rePoll.call("")
    this.snapshot = this.withLiveStatus(this.snapshot)
    this.deps.eventBus.publish({ type: "monitor.updated", snapshot: this.getSnapshot() })
  }

  private withLiveStatus(snapshot: MonitorSnapshot): MonitorSnapshot {
    const conversations = snapshot.conversations.map((row) =>
      this.liveStatus.has(row.id) ? { ...row, status: this.liveStatus.get(row.id) ?? null } : row,
    )
    return { ...snapshot, conversations }
  }

  /** Sends an ask to open pages at once. A session the last poll did not see yet needs a new poll for its title. */
  private publishAsks() {
    if (!this.snapshot.updatedAt) return
    const snapshot = this.getSnapshot()
    this.deps.eventBus.publish({ type: "monitor.updated", snapshot })
    const known = new Set(snapshot.conversations.map((row) => row.id))
    if (snapshot.inbox.every((item) => known.has(item.conversationId))) return
    this.rePoll.call("")
  }

  /** Collects from every source. A call made while one is running waits for that one instead of getting old data. */
  refresh(): Promise<MonitorSnapshot> {
    this.inFlight ??= this.collect().finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  private async collect(): Promise<MonitorSnapshot> {
    // What happens from here on may be newer than what the sources say.
    this.liveStatus.clear()
    try {
      const [ultron, wa, extras] = await Promise.all([
        collectUltronMonitor(),
        collectWaMonitor(),
        this.collectInternal(),
      ])
      const conversations = mergeConversations(ultron.conversations, wa.conversations, ...extras.map((r) => r.conversations))
      const alerts = keepFirstSeen([...buildAlerts(ultron, wa), ...extras.flatMap((r) => r.alerts), ...(this.deps.moreAlerts?.() ?? [])], this.snapshot.alerts)

      const next: MonitorSnapshot = {
        updatedAt: Date.now(),
        channels: [...ultron.channels, ...wa.channels, ...extras.flatMap((r) => r.channels)],
        conversations,
        alerts,
        inbox: [],
      }

      this.snapshot = this.withLiveStatus(next)
      const current = this.getSnapshot()
      this.deps.eventBus.publish({
        type: "monitor.updated",
        snapshot: current,
      })

      this.emitNotifyAlerts(alerts)
      return current
    } catch (error) {
      this.deps.logger?.warn({ error }, "Channel monitor refresh failed")
      return this.getSnapshot()
    }
  }

  /** CodeNomad / NomadWorks / OpenCode: in-process sources. One failing never blanks the others. */
  private async collectInternal(): Promise<CollectorResult[]> {
    const jobs: Array<Promise<CollectorResult>> = []
    const { codenomad, opencode, nomadworks } = this.deps
    if (codenomad) jobs.push(Promise.resolve().then(() => collectCodeNomadMonitor(codenomad)))
    if (nomadworks !== false) jobs.push(collectNomadWorksMonitor())
    if (opencode) jobs.push(collectOpenCodeMonitor(opencode, this.openCodeAsks))
    const settled = await Promise.allSettled(jobs)
    return settled.flatMap((result) => {
      if (result.status === "fulfilled") return [result.value]
      this.deps.logger?.warn({ error: result.reason }, "Channel monitor collector failed")
      return []
    })
  }

  async loadThread(conversation: ChannelConversation): Promise<ChannelMessage[]> {
    switch (conversation.source) {
      case "ultron":
        return fetchUltronThread(conversation.channel, conversation.peerId)
      case "wa":
        return fetchWaThread(conversation.peerId)
      case "codenomad":
        return this.deps.codenomad ? fetchCodeNomadThread(this.deps.codenomad, conversation.peerId) : []
      case "nomadworks":
        return fetchNomadWorksThread(conversation.peerId)
      case "opencode":
        return this.deps.opencode
          ? fetchOpenCodeThread(this.deps.opencode, conversation.channel, conversation.peerId)
          : []
      default:
        return []
    }
  }

  /** One tool call in full, or null when there is no such call. */
  async loadStep(conversation: ChannelConversation, messageId: string, stepId: string): Promise<MonitorStepPayload | null> {
    const { codenomad, opencode } = this.deps
    if (conversation.source === "codenomad" && codenomad) return fetchCodeNomadStep(codenomad, conversation.peerId, messageId, stepId)
    if (conversation.source === "opencode" && opencode) {
      return fetchOpenCodeStep(opencode, conversation.channel, conversation.peerId, messageId, stepId)
    }
    return null
  }

  private emitNotifyAlerts(alerts: MonitorAlert[]) {
    const notifyInstanceId = process.env.CHANNEL_MONITOR_NOTIFY_INSTANCE_ID?.trim()
    const registry = this.deps.notifyRegistry
    if (!notifyInstanceId || !registry) return

    for (const alert of alerts) {
      if (alert.severity !== "warning" && alert.severity !== "error" && alert.severity !== "critical") continue
      const key = `${alert.code}:${alert.message}`
      if (this.alertedKeys.has(key)) continue
      this.alertedKeys.add(key)
      registry.register({
        instanceId: notifyInstanceId,
        source: "system",
        category: "channels",
        priority: alert.severity === "critical" ? "urgent" : "high",
        severity: alert.severity === "critical" ? "critical" : alert.severity === "error" ? "error" : "warning",
        eventType: alert.code,
        title: alert.title,
        message: alert.message,
        metadata: { monitorAlertId: alert.id },
      })
    }
  }
}

/** Per-source cap so a busy channel (wa has ~1,000 chats) cannot push the others off the list. */
const MAX_PER_SOURCE = 60
const MAX_TOTAL = 300

function recency(row: ChannelConversation): number {
  return Date.parse(row.lastMessageAt ?? row.updatedAt ?? "") || 0
}

function mergeConversations(...lists: ChannelConversation[][]): ChannelConversation[] {
  const merged = lists.flatMap((list) => [...list].sort((a, b) => recency(b) - recency(a)).slice(0, MAX_PER_SOURCE))
  merged.sort((a, b) => recency(b) - recency(a))
  return merged.slice(0, MAX_TOTAL)
}

/** An alert that was already open keeps the time it was first raised, so its age means something. */
function keepFirstSeen(alerts: MonitorAlert[], previous: MonitorAlert[]): MonitorAlert[] {
  const firstSeen = new Map(previous.map((alert) => [alert.id, alert.at]))
  return alerts.map((alert) => ({ ...alert, at: firstSeen.get(alert.id) ?? alert.at }))
}

function buildAlerts(
  ultron: Awaited<ReturnType<typeof collectUltronMonitor>>,
  wa: Awaited<ReturnType<typeof collectWaMonitor>>,
): MonitorAlert[] {
  const now = Date.now()
  const alerts: MonitorAlert[] = []

  if (!ultron.reachable) {
    alerts.push({
      id: "ultron-down",
      severity: "error",
      code: "CHANNEL_ULTRON_DOWN",
      title: "Ultron unreachable",
      message: "CodeNomad cannot reach Ultron on loopback — voice may fall back to legacy engines.",
      at: now,
      source: "ultron",
    })
  }

  if (!wa.reachable) {
    alerts.push({
      id: "wa-down",
      severity: "warning",
      code: "CHANNEL_WA_DOWN",
      title: "wa inbox unreachable",
      message: "The WhatsApp inbox sidecar is not responding on loopback.",
      at: now,
      source: "wa",
    })
  }

  if (wa.reachable && wa.status && wa.status.engine?.live !== true) {
    const session = wa.status.engine?.session
    alerts.push({
      id: "wa-session",
      severity: "error",
      code: "CHANNEL_WA_SESSION_DOWN",
      title: "WhatsApp session disconnected",
      message: `${session?.name ? `"${session.name}"` : "The WhatsApp session"} is ${session?.status ?? "not live"}; no messages are being received.`,
      at: now,
      source: "wa",
    })
  }

  if (wa.authRequired) {
    alerts.push({
      id: "wa-auth",
      severity: "warning",
      code: "CHANNEL_WA_AUTH",
      title: "wa monitor not authorised",
      message: "wa answered 401. Set WA_MONITOR_TOKEN in starworld/.env.local and restart the wa sidecar.",
      at: now,
      source: "wa",
    })
  }

  const queueAlert = wa.status?.queueAlert
  if (queueAlert?.message) {
    const severity =
      queueAlert.severity === "critical" ? "critical" : queueAlert.severity === "warning" ? "warning" : "info"
    alerts.push({
      id: "wa-queue",
      severity,
      code: "CHANNEL_WA_QUEUE",
      title: "WhatsApp queue",
      message: queueAlert.message,
      at: now,
      source: "wa",
    })
  }

  if (wa.status?.stats?.needsReview && wa.status.stats.needsReview > 0) {
    alerts.push({
      id: "wa-review",
      severity: "warning",
      code: "CHANNEL_WA_NEEDS_REVIEW",
      title: "Conversations need review",
      message: `${wa.status.stats.needsReview} chat(s) marked needs_review in wa.`,
      at: now,
      source: "wa",
    })
  }

  return alerts
}