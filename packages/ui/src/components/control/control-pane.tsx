import { For, Match, Show, Switch, createMemo, createSignal, onCleanup, onMount } from "solid-js"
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
import { ControlOrchestra } from "./control-orchestra"
import { AttentionList, ModelList, SourceList } from "./control-lists"
import "../../styles/panels/control.css"
import "../../styles/panels/control-board.css"
import "../../styles/panels/control-assistant.css"
import "../../styles/panels/control-orchestra.css"

const VIEWS = ["orchestra", "highway", "flat"] as const
type View = (typeof VIEWS)[number]
const VIEW_KEY = "codenomad.control.view"
const lastView = () => VIEWS.find((view) => view === localStorage.getItem(VIEW_KEY)) ?? "orchestra"

/** Mistro Control: all work going on, from idea to done, with what is in its way. Three views of the same work. */
export function ControlPane(props: { onOpenConversation: (id: string) => void }) {
  const { t } = useI18n()
  const [chosen, setChosen] = createSignal<View>(lastView())
  const choose = (view: View) => {
    setChosen(view)
    localStorage.setItem(VIEW_KEY, view)
  }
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
  /** Phones and browsers without 3D have the flat one. */
  const view = (): View => (failed() || small() ? "flat" : chosen())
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
                  <For each={VIEWS}>
                    {(one) => <button type="button" class="monitor-chip" data-active={view() === one} aria-pressed={view() === one} onClick={() => choose(one)}>{t(`control.mode.${one}` as never)}</button>}
                  </For>
                </div>
              </Show>
            </div>
            <Show when={workMapFailed()}><p class="control-note" role="status">{t("control.failed")}</p></Show>
            <Show when={failed()}><p class="control-note monitor-muted">{t("monitor.scene.failed")}</p></Show>
            <Show when={items().length > 0} fallback={<p class="control-note monitor-muted">{t("control.empty")}</p>}>
              <Switch fallback={<ControlBoard items={items().filter((item) => shown(item.id))} selected={selectedId()} onSelect={select} />}>
                <Match when={view() === "orchestra"}>
                  <ControlOrchestra map={map()} item={(id) => byId().get(id)} shown={shown} selected={selectedId()} onSelect={setSelectedId} onFail={() => setFailed(true)} />
                </Match>
                <Match when={view() === "highway"}>
                  <ControlHighway highway={highway()} item={(id) => byId().get(id)} shown={shown} selected={selectedId()} onSelect={select} onFail={() => setFailed(true)} />
                  <Show when={highway().hidden > 0}><p class="monitor-muted">{t("control.hidden", { count: highway().hidden })}</p></Show>
                </Match>
              </Switch>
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
