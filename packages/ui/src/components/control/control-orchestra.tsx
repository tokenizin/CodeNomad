import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import type { WorkItem, WorkMapPayload } from "@codenomad/api-types"
import { WORK_STAGES, workState } from "../../lib/highway"
import { useI18n } from "../../lib/i18n"
import { createListening } from "../../lib/orchestra/listen"
import type { OrchestraPoints, createOrchestraScene } from "../../lib/orchestra/scene"
import { scoreBuilder, type Seating, type Section } from "../../lib/orchestra/score"
import { mistro } from "../../stores/mistro"
import { stageKey, stateKey, toolKey } from "./control-labels"

const SEATINGS: readonly Seating[] = ["project", "tool", "model"]
const PARTS = ["plays", "asks", "broken", "tangled", "astray", "waits", "rests", "done"] as const

/** The living orchestra with its names. What it shows is also in the lists beside it and in the flat view, for the keyboard. */
export function ControlOrchestra(props: {
  map: WorkMapPayload
  item: (id: string) => WorkItem | undefined
  shown: (id: string) => boolean
  selected?: string
  /** None: nothing is open any more. */
  onSelect: (id: string | undefined) => void
  /** It cannot run here. */
  onFail: () => void
}) {
  const { t } = useI18n()
  let host!: HTMLDivElement
  const [scene, setScene] = createSignal<ReturnType<typeof createOrchestraScene>>()
  const [points, setPoints] = createSignal<OrchestraPoints>()
  const [hover, setHover] = createSignal<{ id: string; x: number; y: number } | null>(null)
  const [seating, setSeating] = createSignal<Seating>("project")
  const [visited, setVisited] = createSignal<string>()
  const [playing, setPlaying] = createSignal(!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  const [slow, setSlow] = createSignal(false)
  const [sound, setSound] = createSignal<ReturnType<typeof createListening>>()

  const build = scoreBuilder()
  const score = createMemo(() => build(props.map.items, props.map.overlaps, props.map.sources, seating()))
  const keyOf = (section: Section) => `${section.kind}:${section.name}`
  const keys = createMemo(() => score().sections.map(keyOf), [], { equals: (a, b) => a.join("\n") === b.join("\n") })
  const sectionAt = (key: string) => score().sections.find((section) => keyOf(section) === key)
  const nameOf = (section: Section) => {
    if (section.kind === "more") return t("control.orchestra.more")
    if (section.kind === "none") return t("control.orchestra.noModel")
    return seating() === "tool" ? t(toolKey(section.name as WorkItem["tool"])) : section.name
  }
  /** Keeps a name inside the picture. */
  const inside = (x: number, half: number) => Math.max(half + 4, Math.min(host.clientWidth - half - 4, x))
  /** Names stop before they reach the next one. */
  const roomFor = (index: number) => {
    const all = points()?.sections ?? []
    const here = all[index]
    const beside = here ? all.filter((other) => other !== here && Math.abs(other.y - here.y) < 28) : []
    const gaps = beside.map((other) => Math.abs(other.x - here!.x))
    return Math.max(44, Math.min(160, ...gaps.map((gap) => gap - 8)))
  }
  const away = () => Boolean(visited() || props.selected)
  const hovered = () => (hover()?.id === props.selected ? undefined : props.item(hover()?.id ?? ""))

  const voiceOf = (id: string) => {
    const project = props.item(id)?.project
    return [...new Set(props.map.items.map((item) => item.project))].sort().indexOf(project ?? "")
  }
  const calls = createMemo(() => new Set(score().players.filter((player) => player.part === "asks").map((player) => player.id)))
  createEffect(on(calls, (now, before) => before && [...now].some((id) => !before.has(id)) && sound()?.bell(), { defer: true }))

  onMount(() => {
    let gone = false
    onCleanup(() => {
      gone = true
      scene()?.dispose()
      sound()?.close()
    })
    import("../../lib/orchestra/scene")
      .then(({ createOrchestraScene }) => {
        if (gone) return
        setScene(
          createOrchestraScene(host, {
            onLayout: setPoints,
            onHover: (id, x, y) => setHover(id ? { id, x, y } : null),
            onPick: (id) => (id ? props.onSelect(id) : back()),
            onLost: () => props.onFail(),
            onSlow: () => {
              setSlow(true)
              setPlaying(false)
            },
            onStroke: (id) => props.shown(id) && sound()?.stroke(voiceOf(id), Boolean(props.item(id)?.flags.includes("overlap"))),
          }),
        )
      })
      .catch(() => !gone && props.onFail())
  })
  createEffect(() => scene()?.play(playing()))
  createEffect(() => scene()?.update(score(), (id) => props.item(id)?.strokes, props.map.updatedAt))
  createEffect(() => scene()?.show(props.shown, props.selected))
  createEffect(() => scene()?.conduct(mistro()?.busy ?? false))
  createEffect(() => scene()?.visit(sectionAt(visited() ?? "")?.seat.angle))

  /** One step back: from a player to its section, if it was reached from there, and then to the whole. */
  function back() {
    if (props.selected) props.onSelect(undefined)
    else setVisited(undefined)
  }
  const whole = () => {
    props.onSelect(undefined)
    setVisited(undefined)
  }
  const listen = () => {
    sound()?.close()
    setSound(sound() ? undefined : createListening())
  }

  return (
    <>
      <div class="control-bar control-orchestra-bar">
        <div class="monitor-views" role="group" aria-label={t("control.orchestra.seating")}>
          <For each={SEATINGS}>
            {(by) => (
              <button type="button" class="monitor-chip" data-active={seating() === by} aria-pressed={seating() === by} onClick={() => { setVisited(undefined); setSeating(by) }}>
                {t(`control.orchestra.by.${by}` as never)}
              </button>
            )}
          </For>
        </div>
        <button type="button" class="monitor-chip" onClick={() => { setSlow(false); setPlaying(!playing()) }}>{t(playing() ? "control.orchestra.pause" : "control.orchestra.play")}</button>
        <button type="button" class="monitor-chip" data-active={Boolean(sound())} aria-pressed={Boolean(sound())} onClick={listen}>{t("control.orchestra.listen")}</button>
        <Show when={away()}><button type="button" class="monitor-chip" onClick={whole}>{t("control.orchestra.whole")}</button></Show>
      </div>
      <Show when={slow()}><p class="control-note" role="status">{t("control.orchestra.slow")}</p></Show>
      <div ref={host} class="control-orchestra" data-testid="control-orchestra">
        <For each={WORK_STAGES}>
          {(stage, index) => (
            <Show when={!away() && points()?.lines[index()]}>
              {(point) => <span class="control-line-name" style={{ left: `${Math.max(8, point().x)}px`, top: `${point().y}px` }}>{t(stageKey(stage))}</span>}
            </Show>
          )}
        </For>
        <For each={keys()}>
          {(key, index) => (
            <Show when={!away() && points()?.sections[index()] && sectionAt(key)}>
              {(section) => (
                <button type="button" class="control-section-name" title={nameOf(section())} style={{ left: `${inside(points()!.sections[index()]!.x, 44)}px`, top: `${points()!.sections[index()]!.y}px`, "max-width": `${roomFor(index())}px` }} onClick={() => setVisited(key)}>
                  {nameOf(section())}
                </button>
              )}
            </Show>
          )}
        </For>
        <For each={score().absent}>
          {(chair, index) => (
            <Show when={!away() && points()?.absent[index()]}>
              {(point) => <span class="control-absent-name" style={{ left: `${inside(point().x, 56)}px`, top: `${point().y}px` }}>{t("control.orchestra.absent", { tool: t(toolKey(chair.tool)) })}</span>}
            </Show>
          )}
        </For>
        <Show when={hovered()}>
          {(item) => (
            <div class="monitor-scene-tip" style={{ left: `${hover()?.x ?? 0}px`, top: `${hover()?.y ?? 0}px` }}>
              <strong>{item().title}</strong> · {t(stateKey(workState(item())))} · {t(toolKey(item().tool))}
            </div>
          )}
        </Show>
      </div>
      <Show when={score().hidden > 0}><p class="monitor-muted">{t("control.hidden", { count: score().hidden })}</p></Show>
      <details class="control-legend">
        <summary>{t("control.orchestra.hint")}</summary>
        <dl>
          <For each={PARTS}>
            {(part) => (
              <div>
                <dt>{t(`control.orchestra.part.${part}` as never)}</dt>
                <dd class="monitor-muted">{t(`control.orchestra.sign.${part}` as never)}</dd>
              </div>
            )}
          </For>
        </dl>
      </details>
    </>
  )
}
