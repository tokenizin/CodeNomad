import { newControlAlerts } from "../lib/highway"
import { tGlobal } from "../lib/i18n"
import { showToastNotification } from "../lib/notifications"
import { serverEvents } from "../lib/server-events"

/** Alerts shown already. Null until the first news, so opening the app does not repeat old ones. */
let shown: Set<string> | null = null

/** Tells of work that went wrong, whatever page is open. Several at once come as one. */
serverEvents.on("monitor.updated", (event) => {
  if (event.type !== "monitor.updated") return
  const { alerts } = event.snapshot
  const fresh = newControlAlerts(alerts, shown)
  shown = new Set(alerts.map((alert) => alert.id))
  if (fresh.length === 0) return
  const [first] = fresh
  showToastNotification({
    title: tGlobal("control.alert.title"),
    message: `${tGlobal(`control.alert.${first!.id.split(":")[1]}` as never, {})}: ${first!.subject ?? ""}${fresh.length > 1 ? ` ${tGlobal("control.attention.more", { count: fresh.length - 1 })}` : ""}`,
    variant: "warning",
  })
})
