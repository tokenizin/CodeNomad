import { createSignal } from "solid-js"
import type { WorkMapPayload } from "@codenomad/api-types"
import { serverApi } from "../lib/api-client"
import { getLogger } from "../lib/logger"
import { serverEvents } from "../lib/server-events"

const log = getLogger("channel-monitor")
const EVERY_MS = 10_000
/** The server shares one look among all that ask within a few seconds, so asking sooner brings nothing new. */
const SETTLE_MS = 4000

const [workMap, setWorkMap] = createSignal<WorkMapPayload | null>(null)
const [workMapFailed, setWorkMapFailed] = createSignal(false)

async function loadWorkMap() {
  try {
    setWorkMap(await serverApi.fetchWorkMap())
    setWorkMapFailed(false)
  } catch (error) {
    log.warn("Failed to load the work map", error)
    setWorkMapFailed(true)
  }
}

/** Keeps the map fresh while a view of it is open: soon after something moves, and now and then for what sends no event. */
function watchWorkMap(): () => void {
  let soon: ReturnType<typeof setTimeout> | undefined
  const moved = () => {
    soon ??= setTimeout(() => {
      soon = undefined
      if (!document.hidden) void loadWorkMap()
    }, SETTLE_MS)
  }
  const back = () => !document.hidden && void loadWorkMap()
  const offs = [serverEvents.on("monitor.updated", moved), serverEvents.on("monitor.activity", moved)]
  const timer = setInterval(back, EVERY_MS)
  document.addEventListener("visibilitychange", back)
  void loadWorkMap()
  return () => {
    for (const off of offs) off()
    clearTimeout(soon)
    clearInterval(timer)
    document.removeEventListener("visibilitychange", back)
  }
}

export { loadWorkMap, watchWorkMap, workMap, workMapFailed }
