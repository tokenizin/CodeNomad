import { Button } from "@kobalte/core/button"
import type { Component } from "solid-js"
import { RefreshCw } from "lucide-solid"

import { useI18n } from "../../lib/i18n"
import type { ModelSyncStatus } from "./model-sync-controller"

export interface ModelSyncSyncCardProps {
  status: ModelSyncStatus
  lastSync: number | null
  error: string | null
  testSummary: string | null
  onSync: () => void
  onTestAll: () => void
  onClearCache: () => void
}

/** "Sync / Test / Clear cache" card with the progress, summary and error line. */
export const ModelSyncSyncCard: Component<ModelSyncSyncCardProps> = (props) => {
  const { t } = useI18n()
  return (
    <div class="settings-card">
      <div class="settings-card-header">
        <div class="settings-card-heading-with-icon">
          <RefreshCw class="settings-card-heading-icon" />
          <div>
            <h3 class="settings-card-title">{t("settings.section.modelSync.title")}</h3>
            <p class="settings-card-subtitle">{t("settings.section.modelSync.subtitle")}</p>
          </div>
        </div>
      </div>

      <div class="settings-card-content">
        <div class="settings-action-bar">
          <Button
            class="selector-button selector-button-primary"
            disabled={props.status === "syncing"}
            onClick={props.onSync}
          >
            {props.status === "syncing" ? <span class="spinner spinner-small" /> : <RefreshCw class="w-4 h-4 mr-2" />}
            {t("settings.section.modelSync.syncButton")}
          </Button>

          <Button class="selector-button selector-button-secondary" disabled={props.status !== "idle"} onClick={props.onTestAll}>
            {t("settings.section.modelSync.testModelsButton")}
          </Button>

          <Button class="selector-button selector-button-secondary" disabled={props.status !== "idle"} onClick={props.onClearCache}>
            {t("settings.section.modelSync.clearCacheButton")}
          </Button>
        </div>

        {props.status === "idle" && props.testSummary && (
          <div class="settings-sync-status">
            <span>{props.testSummary}</span>
          </div>
        )}

        {props.status === "idle" && props.error && (
          <div class="settings-sync-status">
            <span class="text-error">{props.error}</span>
          </div>
        )}

        {props.status !== "idle" && (
          <div class="settings-sync-status">
            {props.status === "syncing" && <span>{t("settings.section.modelSync.syncing")}</span>}
            {props.status === "syncComplete" && (
              <span>
                {t("settings.section.modelSync.syncComplete")} {new Date(props.lastSync!).toLocaleTimeString()}
              </span>
            )}
            {props.status === "syncError" && (
              <span class="text-error">
                {t("settings.section.modelSync.syncError")}: {props.error}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
