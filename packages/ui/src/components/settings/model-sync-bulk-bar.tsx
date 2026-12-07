import { Show, createSignal, type Component } from "solid-js"
import { RefreshCw, Trash2 } from "lucide-solid"

import { useI18n } from "../../lib/i18n"

export interface ModelSyncBulkBarProps {
  /** Number of selected rows (across all filters). */
  selectedCount: number
  /** Number of selected rows hidden by the current filters. */
  hiddenSelectedCount: number
  /** True while a sync/test/remove is running — actions are disabled. */
  busy: boolean
  onTestSelected: () => void
  onRemoveSelected: () => void
  onClearSelection: () => void
}

/**
 * Action bar shown while at least one model row is selected: test the
 * selection, or remove it from the model list (after an inline confirmation,
 * because removal is persisted).
 */
export const ModelSyncBulkBar: Component<ModelSyncBulkBarProps> = (props) => {
  const { t } = useI18n()
  const [confirming, setConfirming] = createSignal(false)

  const cancel = () => setConfirming(false)

  return (
    <Show when={props.selectedCount > 0}>
      <div class="model-sync-bulk-bar" role="region" aria-label={t("settings.section.modelSync.bulk.region")}>
        <span class="model-sync-bulk-count" role="status" aria-live="polite">
          {t("settings.section.modelSync.bulk.selected", { count: props.selectedCount })}
          <Show when={props.hiddenSelectedCount > 0}>
            {" "}
            <span class="text-muted-foreground">
              {t("settings.section.modelSync.bulk.hidden", { count: props.hiddenSelectedCount })}
            </span>
          </Show>
        </span>

        <Show
          when={confirming()}
          fallback={
            <div class="model-sync-bulk-actions">
              <button
                type="button"
                class="selector-button selector-button-secondary model-sync-bulk-button"
                disabled={props.busy}
                onClick={props.onTestSelected}
              >
                <RefreshCw class="w-3 h-3" />
                {t("settings.section.modelSync.bulk.test")}
              </button>
              <button
                type="button"
                class="selector-button selector-button-secondary model-sync-bulk-button model-sync-bulk-danger"
                disabled={props.busy}
                onClick={() => setConfirming(true)}
              >
                <Trash2 class="w-3 h-3" />
                {t("settings.section.modelSync.bulk.remove")}
              </button>
              <button
                type="button"
                class="selector-button selector-button-tertiary model-sync-bulk-button"
                onClick={props.onClearSelection}
              >
                {t("settings.section.modelSync.bulk.clear")}
              </button>
            </div>
          }
        >
          <div class="model-sync-bulk-confirm" role="alertdialog" aria-label={t("settings.section.modelSync.bulk.confirmTitle")}>
            <span>{t("settings.section.modelSync.bulk.confirm", { count: props.selectedCount })}</span>
            <button
              type="button"
              class="selector-button selector-button-secondary model-sync-bulk-button model-sync-bulk-danger"
              disabled={props.busy}
              onClick={() => {
                cancel()
                props.onRemoveSelected()
              }}
            >
              <Trash2 class="w-3 h-3" />
              {t("settings.section.modelSync.bulk.confirmRemove")}
            </button>
            <button type="button" class="selector-button selector-button-tertiary model-sync-bulk-button" onClick={cancel}>
              {t("settings.section.modelSync.bulk.cancel")}
            </button>
          </div>
        </Show>
      </div>
    </Show>
  )
}
