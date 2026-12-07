import { For, Show, createMemo, type Component } from "solid-js"

import { useI18n } from "../../lib/i18n"
import {
  ERROR_TYPE_LABEL_KEYS,
  STATUS_FACET_LABEL_KEYS,
  errorTypeCounts,
  statusCounts,
  type ErrorType,
} from "../../lib/model-sync/error-type"
import type { SyncedModelRow } from "../../lib/model-sync/filter-models"

export interface ModelSyncFacetFiltersProps {
  /** All synced rows (unfiltered) — chips and counts reflect what is loaded. */
  rows: readonly SyncedModelRow[]
  selectedStatuses: readonly string[]
  onToggleStatus: (status: string) => void
  selectedErrorTypes: readonly ErrorType[]
  onToggleErrorType: (type: ErrorType) => void
}

/**
 * Multi-select chip groups for filtering the Model Status table by status and
 * by error type. Values within a group are OR-ed; the groups are AND-ed with
 * each other and with the search/provider/capability filters.
 */
export const ModelSyncFacetFilters: Component<ModelSyncFacetFiltersProps> = (props) => {
  const { t } = useI18n()
  const statusOptions = createMemo(() => statusCounts(props.rows))
  const errorOptions = createMemo(() => errorTypeCounts(props.rows))

  return (
    <div class="model-sync-facets">
      <Show when={statusOptions().length > 0}>
        <div class="model-sync-facet" role="group" aria-label={t("settings.section.modelSync.facet.status")}>
          <span class="model-sync-facet-label">{t("settings.section.modelSync.facet.status")}</span>
          <For each={statusOptions()}>
            {(opt) => {
              const active = () => props.selectedStatuses.includes(opt.value)
              return (
                <button
                  type="button"
                  class="model-sync-chip"
                  data-active={active()}
                  data-status={opt.value}
                  aria-pressed={active()}
                  onClick={() => props.onToggleStatus(opt.value)}
                >
                  {t(STATUS_FACET_LABEL_KEYS[opt.value])}
                  <span class="model-sync-chip-count">{opt.count}</span>
                </button>
              )
            }}
          </For>
        </div>
      </Show>

      <Show when={errorOptions().length > 0}>
        <div class="model-sync-facet" role="group" aria-label={t("settings.section.modelSync.facet.errorType")}>
          <span class="model-sync-facet-label">{t("settings.section.modelSync.facet.errorType")}</span>
          <For each={errorOptions()}>
            {(opt) => {
              const active = () => props.selectedErrorTypes.includes(opt.value)
              return (
                <button
                  type="button"
                  class="model-sync-chip"
                  data-active={active()}
                  data-error-type={opt.value}
                  aria-pressed={active()}
                  onClick={() => props.onToggleErrorType(opt.value)}
                >
                  {t(ERROR_TYPE_LABEL_KEYS[opt.value])}
                  <span class="model-sync-chip-count">{opt.count}</span>
                </button>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}
