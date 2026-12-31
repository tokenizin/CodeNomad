import { For, Show } from "solid-js"
import { useI18n } from "../../lib/i18n"
import { MONITOR_SOURCES, MONITOR_STATES, type OverviewChannel, type OverviewRow } from "../../lib/monitor-overview"
import { formatMonitorTime, sourceKey } from "./monitor-labels"

/** Beyond this a channel says how many more there are, so a large one cannot dwarf the rest. */
const MAX_CELLS = 60

/** One channel: its health, one cell per session, and how many are in each state. `compact` leaves out the cells and the rest. */
export function ChannelBlock(props: { channel: OverviewChannel; compact?: boolean; onOpen: () => void }) {
  const { t } = useI18n()
  const states = () => MONITOR_STATES.filter((state) => props.channel.counts[state] > 0)
  /** An offline channel must not look like one where all is quiet. */
  const edge = () => {
    const state = states()[0] ?? "quiet"
    return state === "quiet" && props.channel.health === "down" ? "stuck" : state
  }
  return (
    <button type="button" class="monitor-block" data-state={edge()} data-testid={`channel-${props.channel.source}`} onClick={() => props.onOpen()}>
      <span class="monitor-block-head">
        <strong>{MONITOR_SOURCES.includes(props.channel.source) ? t(sourceKey(props.channel.source)) : props.channel.source}</strong>
        <span class="monitor-health" data-health={props.channel.health}>{t(`monitor.health.${props.channel.health}`)}</span>
      </span>
      <Show when={!props.compact}>
        <span class="monitor-cells" aria-hidden="true">
          <For each={props.channel.cells.slice(0, MAX_CELLS)}>{(state) => <span class="monitor-cell" data-state={state} />}</For>
          <Show when={props.channel.cells.length > MAX_CELLS}>
            <span class="monitor-muted">+{props.channel.cells.length - MAX_CELLS}</span>
          </Show>
        </span>
      </Show>
      <span class="monitor-counts">
        <For each={states()} fallback={<span class="monitor-muted">{t("monitor.emptyConversations")}</span>}>
          {(state) => (
            <span class="monitor-count" data-state={state}>
              <span class="monitor-cell" data-state={state} aria-hidden="true" />
              {t(`monitor.state.${state}`)} <b>{props.channel.counts[state]}</b>
            </span>
          )}
        </For>
      </span>
      <Show when={!props.compact && props.channel.waitingSince}>
        <span class="monitor-muted">{t("monitor.overview.waitingSince", { time: formatMonitorTime(props.channel.waitingSince) })}</span>
      </Show>
      <Show when={!props.compact && (props.channel.alerts > 0 || props.channel.unread > 0)}>
        <span class="monitor-muted">
          {[
            props.channel.alerts > 0 && t("monitor.overview.alerts", { count: props.channel.alerts }),
            props.channel.unread > 0 && t("monitor.overview.unread", { count: props.channel.unread }),
          ].filter(Boolean).join(" · ")}
        </span>
      </Show>
    </button>
  )
}

/** State, progress and last activity of one session. */
export function SessionFacts(props: { entry: OverviewRow }) {
  const { t } = useI18n()
  return (
    <>
      <span class="monitor-counts">
        <span class="monitor-count" data-state={props.entry.state}>
          <span class="monitor-cell" data-state={props.entry.state} aria-hidden="true" />
          {t(`monitor.state.${props.entry.state}`)}
        </span>
        <Show when={props.entry.children.length > 0}>
          <span class="monitor-muted">{t("monitor.overview.subAgents", { count: props.entry.children.length })}</span>
        </Show>
        <Show when={(props.entry.row.unreadCount ?? 0) > 0}>
          <span class="monitor-muted">{t("monitor.overview.unread", { count: props.entry.row.unreadCount ?? 0 })}</span>
        </Show>
        <Show when={formatMonitorTime(props.entry.row.lastMessageAt)}>
          <span class="monitor-muted">{formatMonitorTime(props.entry.row.lastMessageAt)}</span>
        </Show>
      </span>
      <Show when={props.entry.progress !== undefined}>
        <span
          class="monitor-progress"
          role="img"
          aria-label={t("monitor.overview.progress", { percent: props.entry.progress ?? 0 })}
          style={{ "--monitor-progress": `${props.entry.progress ?? 0}%` }}
        />
      </Show>
    </>
  )
}

export function SessionBlock(props: { entry: OverviewRow; onOpen: () => void }) {
  const { t } = useI18n()
  return (
    <button type="button" class="monitor-block" data-state={props.entry.state} data-testid="session-block" onClick={() => props.onOpen()}>
      <strong class="monitor-block-title">{props.entry.row.title || t("monitor.inbox.unknownAgent")}</strong>
      <SessionFacts entry={props.entry} />
    </button>
  )
}
