import { Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useI18n } from "../../lib/i18n"
import { attention, highwayBuilder, matches, type WorkFilter } from "../../lib/highway"
import { watchWorkMap, workMap, workMapFailed } from "../../stores/control"
import { loadMistro } from "../../stores/mistro"
import { serverEvents } from "../../lib/server-events"
import { ControlAssistant } from "./control-assistant"
import { ControlBoard } from "./control-board"
import { ControlDetail } from "./control-detail"
import { ControlFilters } from "./control-filters"
import { ControlHighway } from "./control-highway"
import { AttentionList, ModelList, SourceList } from "./control-lists"
import "../../styles/panels/control.css"
import "../../styles/panels/control-board.css"
import "../../styles/panels/control-assistant.css"

/** Mistro Control: all work going on, on one road from idea to done, with what is in its way. */
export function ControlPane(props: { onOpenConversation: (id: string) => void }) {
  const { t } = useI18n()
  const [flat, setFlat] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const [filter, setFilter] = createSignal<WorkFilter | null>(null)
  const [selectedId, setSelectedId] = createSignal<string>()
  onMount(() => {
    onCleanup(watchWorkMap())
    onCleanup(serverEvents.on("control.changed", () => void loadMistro()))
    void loadMistro()
  })
  // On the page, not the pane: a click on the canvas leaves the focus nowhere.
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || !selectedId()) return
    event.preventDefault()
    setSelectedId(undefined)
  }
  document.addEventListener("keydown", onKey)
  onCleanup(() => document.removeEventListener("keydown", onKey))

  const narrow = window.matchMedia("(max-width: 640px)")
  const [small, setSmall] = createSignal(narrow.matches)
  const onNarrow = () => setSmall(narrow.matches)
  narrow.addEventListener("change", onNarrow)
  onCleanup(() => narrow.removeEventListener("change", onNarrow))

  const items = createMemo(() => workMap()?.items ?? [])
  const build = highwayBuilder()
  const highway = createMemo(() => build(items(), workMap()?.overlaps ?? []))
  const byId = createMemo(() => new Map(items().map((item) => [item.id, item])))
  const selected = () => byId().get(selectedId() ?? "")
  const solid = () => !flat() && !failed() && !small()
  const shown = (id: string) => {
    const item = byId().get(id)
    return Boolean(item && matches(item, filter()))
  }
  const select = (id: string) => setSelectedId((before) => (before === id ? undefined : id))

  return (
    <Show
      when={workMap()}
      fallback={<p class="control-note monitor-muted" role="status">{t(workMapFailed() ? "control.failed" : "control.loading")}</p>}
    >
      {(map) => (
        <div class="control" data-testid="control">
          <section class="control-main" aria-label={t("monitor.view.control")}>
            <div class="control-bar">
              <ControlFilters items={items()} filter={filter()} onFilter={setFilter} />
              <Show when={!small() && !failed()}>
                <div class="monitor-views" role="group" aria-label={t("control.mode.label")}>
                  <button type="button" class="monitor-chip" data-active={!flat()} aria-pressed={!flat()} onClick={() => setFlat(false)}>{t("control.mode.highway")}</button>
                  <button type="button" class="monitor-chip" data-active={flat()} aria-pressed={flat()} onClick={() => setFlat(true)}>{t("control.mode.flat")}</button>
                </div>
              </Show>
            </div>
            <Show when={workMapFailed()}><p class="control-note" role="status">{t("control.failed")}</p></Show>
            <Show when={failed()}><p class="control-note monitor-muted">{t("monitor.scene.failed")}</p></Show>
            <Show when={items().length > 0} fallback={<p class="control-note monitor-muted">{t("control.empty")}</p>}>
              <Show when={solid()} fallback={<ControlBoard items={items().filter((item) => shown(item.id))} selected={selectedId()} onSelect={select} />}>
                <ControlHighway highway={highway()} item={(id) => byId().get(id)} shown={shown} selected={selectedId()} onSelect={select} onFail={() => setFailed(true)} />
                <Show when={highway().hidden > 0}><p class="monitor-muted">{t("control.hidden", { count: highway().hidden })}</p></Show>
              </Show>
              <Show when={map().hidden > 0}><p class="monitor-muted">{t("control.cut", { count: map().hidden })}</p></Show>
            </Show>
          </section>
          <aside class="control-side">
            <Show when={selected()}>
              {(item) => (
                <ControlDetail item={item()} overlaps={map().overlaps} find={(id) => byId().get(id)} onSelect={setSelectedId} onClose={() => setSelectedId(undefined)} onOpenConversation={props.onOpenConversation} />
              )}
            </Show>
            <ControlAssistant />
            <AttentionList items={attention(items())} selected={selectedId()} onSelect={select} />
            <ModelList models={map().models} filter={filter()} onFilter={setFilter} />
            <SourceList sources={map().sources} />
          </aside>
        </div>
      )}
    </Show>
  )
}
