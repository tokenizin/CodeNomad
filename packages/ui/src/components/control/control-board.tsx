import { For, Show, createMemo } from "solid-js"
import type { WorkItem } from "@codenomad/api-types"
import { WORK_STAGES, byProject, workState } from "../../lib/highway"
import { useI18n } from "../../lib/i18n"
import { flagKey, stageKey, stateKey, toolKey } from "./control-labels"

/** One piece of work as a button. */
export function WorkCard(props: { item: WorkItem; selected: boolean; onSelect: (id: string) => void }) {
  const { t } = useI18n()
  return (
    <button type="button" class="control-card" data-state={workState(props.item)} data-selected={props.selected} aria-pressed={props.selected} onClick={() => props.onSelect(props.item.id)}>
      <strong class="control-card-title">{props.item.title}</strong>
      <span class="monitor-muted">
        {t(toolKey(props.item.tool))}
        <Show when={props.item.branch}> · {props.item.branch}</Show>
      </span>
      <Show when={props.item.flags.length > 0 || props.item.running}>
        <span class="control-card-why">{props.item.flags.map((flag) => t(flagKey(flag))).join(" · ") || t(stateKey(workState(props.item)))}</span>
      </Show>
    </button>
  )
}

/** The highway laid flat: the same roads and stages, in words. */
export function ControlBoard(props: { items: WorkItem[]; selected?: string; onSelect: (id: string) => void }) {
  const { t } = useI18n()
  const byId = createMemo(() => new Map(props.items.map((item) => [item.id, item])))
  const projects = createMemo(() => byProject(props.items))
  const names = createMemo(() => [...projects().keys()], undefined, { equals: (a, b) => a.join("\0") === b.join("\0") })
  // By id, so a live update keeps the focus.
  const idsAt = (project: string, stage: string) => (projects().get(project) ?? []).filter((item) => item.stage === stage).map((item) => item.id)
  return (
    <div class="control-board" data-testid="control-board">
      <For each={names()} fallback={<p class="monitor-muted">{t("control.filter.none")}</p>}>
        {(project) => (
          <section class="control-road" aria-label={project}>
            <h2 class="control-road-title">{project}</h2>
            <div class="control-road-stages">
              <For each={WORK_STAGES}>
                {(stage) => (
                  <div class="control-stage" data-empty={idsAt(project, stage).length === 0}>
                    <h3 class="monitor-muted">{t(stageKey(stage))}</h3>
                    <For each={idsAt(project, stage)}>
                      {(id) => <Show when={byId().get(id)}>{(item) => <WorkCard item={item()} selected={props.selected === id} onSelect={props.onSelect} />}</Show>}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </section>
        )}
      </For>
    </div>
  )
}
