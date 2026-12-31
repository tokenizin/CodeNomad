import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useI18n } from "../../lib/i18n"
import type { MonitorOverview } from "../../lib/monitor-overview"
import type { ScenePick, createMonitorScene } from "../../lib/monitor-scene"
import { assignSlots, visibleSessions, type Slots } from "../../lib/monitor-slots"
import { ChannelBlock } from "./monitor-blocks"

/** The overview's blocks in 3D (a trial). Same data and same moves as the flat blocks; the names on it are HTML buttons. */
export function MonitorScene(props: {
  overview: MonitorOverview
  /** Shows one channel's plate alone. */
  source?: string
  onOpen: (pick: ScenePick) => void
  /** 3D cannot run here. */
  onFail: () => void
}) {
  const { t } = useI18n()
  let host!: HTMLDivElement
  const [scene, setScene] = createSignal<ReturnType<typeof createMonitorScene>>()
  const [points, setPoints] = createSignal(new Map<string, { x: number; y: number }>())
  const [hover, setHover] = createSignal<{ id: string; x: number; y: number } | null>(null)

  const sources = createMemo(() => props.overview.channels.map((channel) => channel.source))
  const channelOf = (source: string) => props.overview.channels.find((channel) => channel.source === source)
  const hovered = () => props.overview.rows.get(hover()?.id ?? "")

  let slots = new Map<string, Slots>()
  const channels = createMemo(() => {
    slots = new Map(
      props.overview.channels.map((channel) => [
        channel.source,
        assignSlots(slots.get(channel.source) ?? new Map(), visibleSessions(props.overview, channel.source)),
      ]),
    )
    return props.overview.channels.map((channel) => ({
      source: channel.source,
      offline: channel.health === "down",
      blocks: [...slots.get(channel.source)!].map(([id, slot]) => {
        const entry = props.overview.rows.get(id)!
        return { id, slot, state: entry.own, small: Boolean(entry.row.parentId && props.overview.rows.has(entry.row.parentId)) }
      }),
    }))
  })

  onMount(() => {
    let gone = false
    onCleanup(() => {
      gone = true
      scene()?.dispose()
    })
    // Loaded when first asked for, so the panel does not carry three.js.
    import("../../lib/monitor-scene")
      .then(({ createMonitorScene }) => {
        if (gone) return
        setScene(
          createMonitorScene(host, {
            onLayout: setPoints,
            onHover: (pick, x, y) => setHover(pick?.id ? { id: pick.id, x, y } : null),
            onPick: (pick) => props.onOpen(pick),
            onLost: () => props.onFail(),
          }),
        )
      })
      .catch(() => !gone && props.onFail())
  })
  createEffect(() => scene()?.update(channels(), props.source))

  return (
    <>
      <div ref={host} class="monitor-scene" data-level={props.source ? "channel" : "channels"} data-testid="monitor-scene">
        <Show when={!props.source}>
          <For each={sources()}>
            {(source) => (
              <Show when={points().get(source)}>
                {(point) => (
                  <div class="monitor-scene-label" style={{ left: `${point().x}px`, top: `${point().y}px` }}>
                    <Show when={channelOf(source)}>{(channel) => <ChannelBlock channel={channel()} compact onOpen={() => props.onOpen({ source })} />}</Show>
                  </div>
                )}
              </Show>
            )}
          </For>
        </Show>
        <Show when={hovered()}>
          {(entry) => (
            <div class="monitor-scene-tip" style={{ left: `${hover()?.x ?? 0}px`, top: `${hover()?.y ?? 0}px` }}>
              <strong>{entry().row.title || t("monitor.inbox.unknownAgent")}</strong> · {t(`monitor.state.${entry().own}`)}
            </div>
          )}
        </Show>
      </div>
      <p class="monitor-muted">{t("monitor.scene.hint")}</p>
    </>
  )
}
