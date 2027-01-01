import { For, Show, createEffect, createMemo, on } from "solid-js"
import { X } from "lucide-solid"
import type { WorkFlag, WorkItem, WorkOverlap } from "@codenomad/api-types"
import { workState } from "../../lib/highway"
import { useI18n } from "../../lib/i18n"
import { formatMonitorTime } from "../monitor/monitor-labels"
import { ControlGoal } from "./control-goal"
import { stageKey, stateKey, toolKey } from "./control-labels"

/** One piece of work: where it stands, why it is marked, and what it is tied to. */
export function ControlDetail(props: {
  item: WorkItem
  overlaps: WorkOverlap[]
  find: (id: string) => WorkItem | undefined
  onSelect: (id: string) => void
  onClose: () => void
  onOpenConversation: (id: string) => void
}) {
  const { t } = useI18n()
  let section!: HTMLElement
  createEffect(on(() => props.item.id, () => section.scrollIntoView({ block: "nearest" })))
  const why = (flag: WorkFlag) => t(`control.why.${flag}` as never, { names: props.item.waitingFor.join(", ") })
  const facts = () =>
    [
      [t("control.detail.stage"), t(stageKey(props.item.stage))],
      [t("control.detail.project"), props.item.project],
      [t("control.detail.branch"), props.item.branch],
      [t("control.detail.tool"), t(toolKey(props.item.tool))],
      [t("control.detail.model"), props.item.model],
      [t("control.detail.progress"), props.item.progress === undefined ? undefined : `${props.item.progress}%`],
      [t("control.detail.files"), props.item.openFiles || undefined],
      [t("control.detail.usual"), props.item.typicalDays === undefined ? undefined : t("control.detail.days", { days: props.item.typicalDays })],
      [t("control.detail.begun"), formatMonitorTime(props.item.createdAt)],
      [t("control.detail.updated"), formatMonitorTime(props.item.updatedAt)],
    ].filter(([, value]) => value) as Array<[string, string | number]>
  const clashes = createMemo(() =>
    props.overlaps.flatMap((overlap) => {
      const other = overlap.a === props.item.id ? overlap.b : overlap.b === props.item.id ? overlap.a : undefined
      const item = other && props.find(other)
      return item ? [{ overlap, item }] : []
    }),
  )
  const tied = createMemo(() => [...new Set([...props.item.dependsOn, ...(props.item.taskId ? [props.item.taskId] : [])])].flatMap((id) => props.find(id) ?? []))
  const Link = (link: { item: WorkItem }) => (
    <button type="button" class="control-link" onClick={() => props.onSelect(link.item.id)}>{link.item.title}</button>
  )

  return (
    <section ref={section} class="control-detail" data-state={workState(props.item)} aria-label={props.item.title} data-testid="control-detail">
      <div class="control-detail-head">
        <h2>{props.item.title}</h2>
        <button type="button" class="monitor-back monitor-touch" style={{ display: "inline-flex" }} aria-label={t("control.detail.close")} onClick={props.onClose}>
          <X class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <p class="control-card-why">{t(stateKey(workState(props.item)))}</p>
      <For each={props.item.flags}>{(flag) => <p class="text-xs">{why(flag)}</p>}</For>
      <For each={clashes()}>
        {({ overlap, item }) => (
          <div class="control-clash">
            <Link item={item} />
            <p class="text-xs">{t(overlap.kind === "overwrite" ? "control.detail.overwrite" : "control.detail.merge", { count: overlap.count })}</p>
            <ul class="control-files">
              <For each={overlap.files}>{(file) => <li>{file}</li>}</For>
            </ul>
          </div>
        )}
      </For>
      <Show when={tied().length > 0}>
        <p class="monitor-muted">{t("control.detail.tied")}</p>
        <For each={tied()}>{(item) => <Link item={item} />}</For>
      </Show>
      <dl class="control-facts">
        <For each={facts()}>{([name, value]) => <><dt>{name}</dt><dd>{value}</dd></>}</For>
      </dl>
      <ControlGoal item={props.item} />
      <Show when={props.item.conversationId}>
        {(id) => <button type="button" class="button-secondary text-xs monitor-touch" onClick={() => props.onOpenConversation(id())}>{t("control.detail.open")}</button>}
      </Show>
    </section>
  )
}
