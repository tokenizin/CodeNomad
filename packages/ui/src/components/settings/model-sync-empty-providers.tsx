import { For, Show, type Component } from "solid-js"

import { useI18n } from "../../lib/i18n"
import type { EmptyProviderNote } from "../../lib/model-sync/provider-groups"

/** Providers whose sync returned no models, with the reason — they have no rows to show. */
export const ModelSyncEmptyProviders: Component<{ notes: EmptyProviderNote[] }> = (props) => {
  const { t } = useI18n()
  return (
    <Show when={props.notes.length > 0}>
      <div class="model-sync-empty-providers" role="note">
        <h5 class="model-sync-details-heading">{t("settings.section.modelSync.emptyProviders.title")}</h5>
        <ul class="model-sync-details-list">
          <For each={props.notes}>
            {(note) => (
              <li>
                <strong>{note.providerName}</strong>
                {" — "}
                {note.reason || t("settings.section.modelSync.emptyProviders.noReason")}
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  )
}
