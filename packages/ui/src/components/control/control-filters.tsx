import { For } from "solid-js"
import type { WorkItem } from "@codenomad/api-types"
import { WORK_STATES, matches, sameFilter, type WorkFilter } from "../../lib/highway"
import { useI18n } from "../../lib/i18n"
import { stageKey, stateKey } from "./control-labels"

/** The whole at a glance: how much is in each state. Each count shows only that. */
export function ControlFilters(props: { items: WorkItem[]; filter: WorkFilter | null; onFilter: (filter: WorkFilter | null) => void }) {
  const { t } = useI18n()
  const rows = [
    { filter: null, label: () => t("control.filter.all") },
    ...WORK_STATES.filter((state) => state !== "quiet").map((state) => ({ filter: { state }, label: () => t(stateKey(state)), state })),
    { filter: { flag: "waitingOn" as const }, label: () => t("control.filter.waitingOn"), state: "quiet" as const },
    { filter: { stage: "done" as const }, label: () => t(stageKey("done")), state: "quiet" as const },
  ]
  return (
    <div class="control-filters" role="group" aria-label={t("control.filter.label")}>
      <For each={rows}>
        {(row) => {
          const active = () => sameFilter(props.filter, row.filter)
          return (
            <button type="button" class="monitor-chip control-filter" data-state={"state" in row ? row.state : undefined} data-active={active()} aria-pressed={active()} onClick={() => props.onFilter(active() ? null : row.filter)}>
              <strong>{props.items.filter((item) => matches(item, row.filter)).length}</strong> {row.label()}
            </button>
          )
        }}
      </For>
    </div>
  )
}
