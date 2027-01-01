import { For, Show, createEffect, createSignal, on } from "solid-js"
import type { WorkItem } from "@codenomad/api-types"
import { useI18n } from "../../lib/i18n"
import { checkGoal, type GoalFailure } from "../../stores/mistro"
import { formatMonitorTime } from "../monitor/monitor-labels"

/** Sets a piece of work against what was asked for. A model judges, so it runs only when asked. */
export function ControlGoal(props: { item: WorkItem }) {
  const { t, locale } = useI18n()
  const [checking, setChecking] = createSignal<string>()
  const [failure, setFailure] = createSignal<GoalFailure | null>(null)
  createEffect(on(() => props.item.id, () => setFailure(null)))
  const check = async () => {
    const { id } = props.item
    setChecking(id)
    const failed = await checkGoal(id, locale())
    if (props.item.id === id) setFailure(failed)
    setChecking(undefined)
  }
  return (
    <div class="control-goal">
      <Show when={props.item.goal}>
        {(goal) => (
          <div data-verdict={goal().verdict} data-testid="control-goal">
            <strong>{t(`control.goal.${goal().verdict}` as never)}</strong>
            <p>{goal().reason}</p>
            <Show when={goal().missing.length > 0}>
              <p class="monitor-muted">{t("control.goal.missing")}</p>
              <ul><For each={goal().missing}>{(part) => <li>{part}</li>}</For></ul>
            </Show>
            <p class="monitor-muted">{t("control.goal.judged", { time: formatMonitorTime(goal().at) })}</p>
          </div>
        )}
      </Show>
      <Show when={failure()}>{(kind) => <p class="mistro-failure" role="alert">{t(`control.goal.failure.${kind()}` as never)}</p>}</Show>
      <button type="button" class="button-secondary text-xs monitor-touch" disabled={checking() !== undefined} onClick={() => void check()}>
        {t(checking() === props.item.id ? "control.goal.checking" : "control.goal.check")}
      </button>
    </div>
  )
}
