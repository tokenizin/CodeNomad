import { For, Show, createMemo } from "solid-js"
import type { WorkItem, WorkModel, WorkSource } from "@codenomad/api-types"
import { sameFilter, type WorkFilter } from "../../lib/highway"
import { useI18n } from "../../lib/i18n"
import { WorkCard } from "./control-board"
import { toolKey } from "./control-labels"

const MAX_LISTED = 12

export function AttentionList(props: { items: WorkItem[]; selected?: string; onSelect: (id: string) => void }) {
  const { t } = useI18n()
  const byId = createMemo(() => new Map(props.items.map((item) => [item.id, item])))
  const ids = createMemo(() => props.items.slice(0, MAX_LISTED).map((item) => item.id))
  return (
    <section aria-label={t("control.attention")} data-testid="control-attention">
      <h2 class="control-side-title">{t("control.attention")}</h2>
      <For each={ids()} fallback={<p class="monitor-muted">{t("control.attention.none")}</p>}>
        {(id) => <Show when={byId().get(id)}>{(item) => <WorkCard item={item()} selected={props.selected === id} onSelect={props.onSelect} />}</Show>}
      </For>
      <Show when={props.items.length > MAX_LISTED}><p class="monitor-muted">{t("control.attention.more", { count: props.items.length - MAX_LISTED })}</p></Show>
    </section>
  )
}

/** Which models carry the work. A row shows only its model's work on the road. */
export function ModelList(props: { models: WorkModel[]; filter: WorkFilter | null; onFilter: (filter: WorkFilter | null) => void }) {
  const { t } = useI18n()
  const byName = createMemo(() => new Map(props.models.map((model) => [model.model, model])))
  const names = createMemo(() => props.models.map((model) => model.model))
  const most = () => Math.max(1, ...props.models.map((model) => model.total))
  const gigabytes = (bytes: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1e9)
  return (
    <section aria-label={t("control.models")} data-testid="control-models">
      <h2 class="control-side-title">{t("control.models")}</h2>
      <For each={names()} fallback={<p class="monitor-muted">{t("control.models.none")}</p>}>
        {(name) => {
          const active = () => sameFilter(props.filter, { model: name })
          return (
            <Show when={byName().get(name)}>
              {(model) => (
                <button type="button" class="control-model" data-held={Boolean(model().queued)} data-selected={active()} aria-pressed={active()} onClick={() => props.onFilter(active() ? null : { model: name })}>
                  <strong>{name}</strong>
                  <span class="control-model-bar" aria-hidden="true">
                    <span data-part="running" style={{ width: `${(model().running / most()) * 100}%` }} />
                    <span data-part="rest" style={{ width: `${((model().total - model().running) / most()) * 100}%` }} />
                  </span>
                  <span class="monitor-muted">{t("control.model.load", { running: model().running, total: model().total })}</span>
                  <Show when={model().queued}>{(count) => <span class="control-model-held">{t("control.model.queued", { count: count() })}</span>}</Show>
                  <Show when={model().rateLimited}>{(count) => <span class="monitor-muted">{t("control.model.limited", { count: count() })}</span>}</Show>
                  <Show when={model().loadedBytes}>{(bytes) => <span class="monitor-muted">{t("control.model.memory", { size: gigabytes(bytes()) })}</span>}</Show>
                </button>
              )}
            </Show>
          )
        }}
      </For>
    </section>
  )
}

/** What the map is made from, and what it cannot see. */
export function SourceList(props: { sources: WorkSource[] }) {
  const { t } = useI18n()
  return (
    <section aria-label={t("control.sources")} data-testid="control-sources">
      <h2 class="control-side-title">{t("control.sources")}</h2>
      <ul class="control-sources">
        <For each={props.sources}>
          {(source) => (
            <li data-connection={source.state}>
              <span>{t(toolKey(source.tool))}</span>
              <span class="monitor-muted">{source.state === "connected" ? source.items : t(`control.connection.${source.state}` as never)}</span>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
