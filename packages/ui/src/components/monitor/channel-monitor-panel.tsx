import { For, Show, createMemo, createSignal } from "solid-js"
import { ArrowLeft, Loader2, Radio } from "lucide-solid"
import { useI18n } from "../../lib/i18n"
import { nestRows } from "../../lib/monitor-tree"
import { MONITOR_SOURCES } from "../../lib/monitor-overview"
import { formatMonitorTime, sourceKey } from "./monitor-labels"
import { MonitorOverviewPane, type OverviewPlace } from "./monitor-overview"
import { ControlPane } from "../control/control-pane"
import "../../stores/control-alerts"
import { MonitorTranscript } from "./monitor-transcript"
import {
  loadThread,
  loading,
  refreshMonitor,
  selectedConversationId,
  snapshot,
} from "../../stores/channel-monitor"
import "../../styles/panels/monitor.css"
import "../../styles/panels/monitor-layout.css"
import "../../styles/panels/monitor-inbox.css"
import "../../styles/panels/monitor-overview.css"
import "../../styles/panels/monitor-blocks.css"
import "../../styles/panels/monitor-steps.css"
import "../../styles/panels/monitor-scene.css"

type View = "overview" | "list" | "control"
type Pane = "overview" | "inbox" | "conversations" | "transcript" | "alerts"
/** Tabs on small screens. On wide ones a view's panes are side by side, with the channels beside the list. */
const PANES: Record<View, Pane[]> = {
  overview: ["overview", "inbox", "alerts"],
  list: ["conversations", "inbox", "transcript", "alerts"],
  control: [],
}

export function ChannelMonitorPanel() {
  const { t } = useI18n()
  const [view, setView] = createSignal<View>("overview")
  /** Draws the overview's blocks in 3D (a trial). */
  const [solid, setSolid] = createSignal(false)
  const [pane, setPane] = createSignal<Pane>("overview")
  const [place, setPlace] = createSignal<OverviewPlace>({})
  const [sourceFilter, setSourceFilter] = createSignal<string>("all")

  const conversations = createMemo(() => snapshot()?.conversations ?? [])
  const channels = createMemo(() => snapshot()?.channels ?? [])
  const alerts = createMemo(() => snapshot()?.alerts ?? [])
  const inbox = createMemo(() => snapshot()?.inbox ?? [])

  const sources = createMemo(() => {
    const present = new Set([...channels().map((row) => row.source), ...conversations().map((row) => row.source)])
    return MONITOR_SOURCES.filter((source) => present.has(source as never))
  })
  const visibleConversations = createMemo(() =>
    nestRows(sourceFilter() === "all" ? conversations() : conversations().filter((row) => row.source === sourceFilter())),
  )

  const sourceLabel = (source: string) => (MONITOR_SOURCES.includes(source) ? t(sourceKey(source)) : source)
  const healthLabel = (health: string) => t(`monitor.health.${health}` as never)
  const paneLabel = (id: Pane) => t(`monitor.sections.${id}` as never)
  const titleOf = (conversationId: string) => conversations().find((row) => row.id === conversationId)?.title ?? t("monitor.inbox.unknownAgent")

  const chips = [
    { id: "overview", view: "overview", solid: false },
    { id: "3d", view: "overview", solid: true },
    { id: "list", view: "list", solid: false },
    { id: "control", view: "control", solid: false },
  ] as const
  const showView = (next: View, inSolid: boolean) => {
    setSolid(inSolid)
    setView(next)
    setPane(PANES[next][0] ?? "overview")
  }

  const goTo = (next: OverviewPlace) => {
    if (next.conversationId && next.conversationId !== selectedConversationId()) void loadThread(next.conversationId)
    setPlace(next)
    setPane("overview")
  }

  const openConversation = (id: string) => {
    if (view() === "control") showView("overview", false)
    if (view() === "overview") return goTo({ source: id.split(":")[0], conversationId: id })
    void loadThread(id)
    setPane("transcript")
  }

  /** Shows the conversations of the channel an alert is about. */
  const openAlert = (source?: string) => {
    if (!source) return
    if (view() === "overview") return goTo({ source })
    setSourceFilter(source)
    setPane("conversations")
  }

  return (
    <div class="monitor-panel">
      <header class="monitor-panel-header">
        <div class="flex items-center gap-2 min-w-0">
          <Radio class="h-4 w-4 shrink-0 text-[var(--sw-gold,#d4af37)]" aria-hidden="true" />
          <h1 class="monitor-panel-title truncate">{t("monitor.title")}</h1>
        </div>
        <div class="monitor-views" role="group" aria-label={t("monitor.view.label")}>
          <For each={chips}>
            {(chip) => {
              const active = () => view() === chip.view && solid() === chip.solid
              return (
                <button type="button" class="monitor-chip" data-view={chip.id} data-active={active()} aria-pressed={active()} onClick={() => showView(chip.view, chip.solid)}>
                  {t(`monitor.view.${chip.id}`)}
                </button>
              )
            }}
          </For>
        </div>
        <button type="button" class="btn-secondary text-xs monitor-touch" disabled={loading()} onClick={() => void refreshMonitor()}>
          <Show when={loading()} fallback={t("monitor.refresh")}>
            <Loader2 class="h-3.5 w-3.5 animate-spin inline-block" />
          </Show>
        </button>
      </header>

      <Show when={view() !== "control"} fallback={<ControlPane onOpenConversation={openConversation} />}>
        <nav class="monitor-tabs" role="tablist" aria-label={t("monitor.title")}>
          <For each={PANES[view()]}>
            {(id) => (
              <button
                type="button"
                role="tab"
                class="monitor-tab"
                aria-selected={pane() === id}
                data-active={pane() === id}
                onClick={() => setPane(id)}
              >
                {paneLabel(id)}
                <Show when={id === "alerts" && alerts().length > 0}>
                  <span class="monitor-badge ml-1">{alerts().length}</span>
                </Show>
                <Show when={id === "inbox" && inbox().length > 0}>
                  <span class="monitor-badge ml-1" data-testid="inbox-count">{inbox().length}</span>
                </Show>
              </button>
            )}
          </For>
        </nav>

        <div class="monitor-panel-body" data-view={view()} data-pane={pane()}>
          <div class="monitor-column" data-column="side">
            <section class="monitor-section" data-pane="channels" aria-label={t("monitor.sections.channels")}>
              <p class="monitor-muted mb-2">{t("monitor.sections.channels")}</p>
              <For each={channels()}>
                {(channel) => (
                  <div class="monitor-channel-card" data-health={channel.health}>
                    <div class="flex items-center justify-between gap-2">
                      <strong class="text-sm min-w-0 break-words">{channel.label}</strong>
                      <span class="monitor-badge shrink-0">{sourceLabel(channel.source)}</span>
                    </div>
                    <p class="monitor-muted mt-1">{healthLabel(channel.health)}</p>
                    <Show when={channel.detail}>
                      <p class="text-xs mt-1 break-words">{channel.detail}</p>
                    </Show>
                  </div>
                )}
              </For>
            </section>

            <section class="monitor-section" data-pane="inbox" aria-label={t("monitor.sections.inbox")}>
              <p class="monitor-muted mb-2">{t("monitor.sections.inbox")}</p>
              <Show when={inbox().length > 0} fallback={<p class="monitor-muted">{t("monitor.inbox.empty")}</p>}>
                <For each={inbox()}>
                  {(item) => (
                    <button type="button" class="monitor-inbox-row" data-kind={item.kind} onClick={() => openConversation(item.conversationId)}>
                      <strong class="text-sm break-words">{titleOf(item.conversationId)}</strong>
                      <p class="text-xs mt-1 break-words">
                        {item.kind === "permission" ? t("monitor.inbox.permission") : t("monitor.inbox.question")}
                      </p>
                      <p class="monitor-muted mt-1">{t("monitor.inbox.since", { time: formatMonitorTime(item.since) })}</p>
                    </button>
                  )}
                </For>
              </Show>
            </section>

            <section class="monitor-section" data-pane="alerts" aria-label={t("monitor.sections.alerts")}>
              <p class="monitor-muted mb-2">{t("monitor.sections.alerts")}</p>
              <Show when={alerts().length > 0} fallback={<p class="monitor-muted">{t("monitor.emptyAlerts")}</p>}>
                <For each={alerts()}>
                  {(alert) => (
                    <button
                      type="button"
                      class="monitor-alert-row"
                      data-severity={alert.severity}
                      disabled={!alert.source}
                      onClick={() => openAlert(alert.source)}
                    >
                      <strong class="text-sm break-words">{alert.title}</strong>
                      <p class="text-xs mt-1 break-words">{alert.message}</p>
                    </button>
                  )}
                </For>
              </Show>
            </section>
          </div>

          <Show when={view() === "list"} fallback={<MonitorOverviewPane place={place()} solid={solid()} onGo={goTo} />}>
            <section class="monitor-section" data-pane="conversations" aria-label={t("monitor.sections.conversations")}>
              <p class="monitor-muted mb-2">{t("monitor.sections.conversations")}</p>
              <Show when={sources().length > 1}>
                <div class="monitor-filters" role="group" aria-label={t("monitor.filter.label")}>
                  <For each={["all", ...sources()]}>
                    {(source) => (
                      <button
                        type="button"
                        class="monitor-chip"
                        data-active={sourceFilter() === source}
                        aria-pressed={sourceFilter() === source}
                        onClick={() => setSourceFilter(source)}
                      >
                        {source === "all" ? t("monitor.filter.all") : sourceLabel(source)}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <Show
                when={visibleConversations().length > 0}
                fallback={<p class="monitor-muted">{t("monitor.emptyConversations")}</p>}
              >
                <For each={visibleConversations()}>
                  {({ row, depth }) => (
                    <button
                      type="button"
                      class="monitor-conversation-row"
                      data-waiting={row.status === "waiting"}
                      style={{ "--monitor-depth": Math.min(depth, 3) }}
                      data-selected={selectedConversationId() === row.id}
                      onClick={() => openConversation(row.id)}
                    >
                      <div class="flex items-center justify-between gap-2">
                        <strong class="text-sm truncate min-w-0">{row.title}</strong>
                        <Show when={(row.unreadCount ?? 0) > 0}>
                          <span class="monitor-badge shrink-0">{row.unreadCount}</span>
                        </Show>
                      </div>
                      <p class="monitor-muted mt-1 break-words">
                        {sourceLabel(row.source)} · {row.channel}
                        <Show when={row.status}> · {row.status}</Show>
                        <Show when={formatMonitorTime(row.lastMessageAt)}> · {formatMonitorTime(row.lastMessageAt)}</Show>
                      </p>
                      <Show when={row.preview}>
                        <p class="text-xs mt-1 truncate">{row.preview}</p>
                      </Show>
                    </button>
                  )}
                </For>
              </Show>
            </section>

            <section class="monitor-section" data-pane="transcript" aria-label={t("monitor.sections.transcript")}>
              <div class="flex items-center gap-2 mb-2">
                <button type="button" class="monitor-back monitor-touch" onClick={() => setPane("conversations")} aria-label={t("monitor.back")}>
                  <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                </button>
                <p class="monitor-muted">{t("monitor.sections.transcript")}</p>
              </div>
              <MonitorTranscript />
            </section>
          </Show>
        </div>
      </Show>
    </div>
  )
}
