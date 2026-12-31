import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { WorkItem } from "@codenomad/api-types"
import { WORK_STAGES, workState, type Highway } from "../../lib/highway"
import type { HighwayPoints, createHighwayScene } from "../../lib/highway-scene"
import { useI18n } from "../../lib/i18n"
import { stageKey, stateKey } from "./control-labels"

/** The 3D highway with its names. What it shows is also in the lists beside it and in the flat view, for the keyboard. */
export function ControlHighway(props: {
  highway: Highway
  item: (id: string) => WorkItem | undefined
  shown: (id: string) => boolean
  selected?: string
  onSelect: (id: string) => void
  /** 3D cannot run here. */
  onFail: () => void
}) {
  const { t } = useI18n()
  let host!: HTMLDivElement
  const [scene, setScene] = createSignal<ReturnType<typeof createHighwayScene>>()
  const [points, setPoints] = createSignal<HighwayPoints>()
  const [hover, setHover] = createSignal<{ id: string; x: number; y: number } | null>(null)
  const hovered = () => props.item(hover()?.id ?? "")
  const projects = createMemo(() => props.highway.roads.map((road) => road.project))
  const count = (project: string) => props.highway.roads.find((road) => road.project === project)?.blocks.length ?? 0

  onMount(() => {
    let gone = false
    onCleanup(() => {
      gone = true
      scene()?.dispose()
    })
    import("../../lib/highway-scene")
      .then(({ createHighwayScene }) => {
        if (gone) return
        setScene(
          createHighwayScene(host, {
            onLayout: setPoints,
            onHover: (id, x, y) => setHover(id ? { id, x, y } : null),
            onPick: (id) => props.onSelect(id),
            onLost: () => props.onFail(),
          }),
        )
      })
      .catch(() => !gone && props.onFail())
  })
  createEffect(() => scene()?.update(props.highway))
  createEffect(() => scene()?.show(props.shown, props.selected))

  return (
    <>
      <div ref={host} class="control-highway" data-testid="control-highway">
        <For each={WORK_STAGES}>
          {(stage, index) => (
            <Show when={points()?.stages[index()]}>
              {(point) => <span class="control-stage-name" style={{ left: `${point().x}px`, top: `${point().y}px` }}>{t(stageKey(stage))}</span>}
            </Show>
          )}
        </For>
        <For each={projects()}>
          {(project) => (
            <Show when={points()?.roads.get(project)}>
              {(point) => (
                <span class="control-road-name" style={{ left: `${point().x}px`, top: `${point().y}px`, "max-width": `${Math.max(48, point().x - 16)}px` }}>
                  <strong>{project}</strong> <span class="monitor-muted">{count(project)}</span>
                </span>
              )}
            </Show>
          )}
        </For>
        <Show when={hovered()}>
          {(item) => (
            <div class="monitor-scene-tip" style={{ left: `${hover()?.x ?? 0}px`, top: `${hover()?.y ?? 0}px` }}>
              <strong>{item().title}</strong> · {t(stateKey(workState(item())))}
            </div>
          )}
        </Show>
      </div>
      <p class="monitor-muted">{t("control.hint")}</p>
    </>
  )
}
