import { createSignal } from "solid-js"
import type { MonitorSnapshotPayload, MonitorThreadPayload } from "@codenomad/api-types"
import { serverApi, type MonitorAnswer } from "../lib/api-client"
import { serverEvents } from "../lib/server-events"
import { getLogger } from "../lib/logger"

const log = getLogger("channel-monitor")

const MONITOR_TAB_ID = "monitor:channels"

const [monitorTabOpen, setMonitorTabOpen] = createSignal(false)
const [snapshot, setSnapshot] = createSignal<MonitorSnapshotPayload | null>(null)
const [loading, setLoading] = createSignal(false)
const [selectedConversationId, setSelectedConversationId] = createSignal<string | null>(null)
const [threadLoading, setThreadLoading] = createSignal(false)
const [threadMessages, setThreadMessages] = createSignal<MonitorThreadPayload["messages"]>([])
/** Goes up with every read of the open thread. */
const [threadReads, setThreadReads] = createSignal(0)

let refreshPromise: Promise<void> | null = null

async function loadSnapshot(fetchSnapshot: () => Promise<MonitorSnapshotPayload>) {
  if (refreshPromise) return refreshPromise
  setLoading(true)
  refreshPromise = fetchSnapshot()
    .then((payload) => {
      setSnapshot({
        updatedAt: payload.updatedAt ?? Date.now(),
        channels: payload.channels ?? [],
        conversations: payload.conversations ?? [],
        alerts: payload.alerts ?? [],
        inbox: payload.inbox ?? [],
      })
    })
    .catch((error) => {
      log.warn("Failed to refresh channel monitor", error)
    })
    .finally(() => {
      setLoading(false)
      refreshPromise = null
    })
  return refreshPromise
}

/** Collects fresh data from every channel. Opening the tab reads the last poll instead, which is instant. */
function refreshMonitor() {
  return loadSnapshot(() => serverApi.refreshMonitor())
}

async function loadThread(conversationId: string) {
  setSelectedConversationId(conversationId)
  setThreadMessages([])
  setThreadLoading(true)
  await readThread(conversationId)
  if (selectedConversationId() === conversationId) setThreadLoading(false)
}

let reading: { id: string; again: boolean; done: Promise<void> } | null = null

/** Reads the open thread, or reads it again after it moved. Calls made during a read share one more, so an old answer never lands last. */
function readThread(conversationId: string): Promise<void> {
  if (reading?.id === conversationId) {
    reading.again = true
    return reading.done
  }
  const current = { id: conversationId, again: false, done: Promise.resolve() }
  reading = current
  current.done = (async () => {
    do {
      current.again = false
      await fetchThread(conversationId)
    } while (current.again && selectedConversationId() === conversationId)
    if (reading === current) reading = null
  })()
  return current.done
}

/** Messages already shown keep their place on the page. */
async function fetchThread(conversationId: string) {
  try {
    const next = (await serverApi.fetchMonitorThread(conversationId)).messages ?? []
    // Another conversation may have been opened while this one was read.
    if (selectedConversationId() !== conversationId) return
    setThreadMessages((prev) => {
      const shown = new Map(prev.map((message) => [message.id, message]))
      return next.map((message) => {
        const same = shown.get(message.id)
        return same && JSON.stringify(same) === JSON.stringify(message) ? same : message
      })
    })
    setThreadReads((count) => count + 1)
  } catch (error) {
    log.warn("Failed to load monitor thread", error)
  }
}

/** Answers an inbox request. The row goes at once; the server tells every other open page. */
async function answerRequest(id: string, answer: MonitorAnswer) {
  await serverApi.answerMonitorRequest(id, answer)
  setSnapshot((prev) => prev && { ...prev, inbox: prev.inbox?.filter((item) => item.id !== id) })
}

function openChannelMonitorTab() {
  setMonitorTabOpen(true)
  void loadSnapshot(() => serverApi.fetchMonitorConversations())
}

function closeChannelMonitorTab() {
  setMonitorTabOpen(false)
}

serverEvents.on("monitor.updated", (event) => {
  if (event.type !== "monitor.updated") return
  setSnapshot(event.snapshot)
})

serverEvents.on("monitor.activity", (event) => {
  if (event.type !== "monitor.activity" || !monitorTabOpen() || event.conversationId !== selectedConversationId()) return
  void readThread(event.conversationId)
})

export {
  answerRequest,
  MONITOR_TAB_ID,
  monitorTabOpen,
  snapshot,
  loading,
  selectedConversationId,
  threadLoading,
  threadMessages,
  threadReads,
  openChannelMonitorTab,
  closeChannelMonitorTab,
  refreshMonitor,
  loadThread,
  readThread,
}
