import { For, Show, type Component } from "solid-js"
import { Info } from "lucide-solid"

import type { ModelCapabilities } from "../../types/session"
import { useI18n } from "../../lib/i18n"
import { CAPABILITY_META } from "../settings/model-sync-capabilities"
import {
  classifyCapabilityState,
  isWholeRowUnknown,
} from "../../lib/model-sync/capability-state"

/**
 * Props for {@link CapabilityIcons}.
 *
 * `capabilities === undefined` means neither the engine `/config/providers`
 * payload nor the model-sync cache spoke on any flag (whole-row `unknown`,
 * SCR-2026-12-05-001 §1.3). A defined object with `f === false` is an explicit
 * "not supported" flag.
 */
export interface CapabilityIconsProps {
  capabilities?: ModelCapabilities
}

/**
 * Render a model row's capability flags with a two-tier visual contract:
 *
 * 1. **Whole-row unknown** (`capabilities === undefined`) — a single muted
 *    "capability data unavailable" chip replaces the icon row. Never `null`.
 * 2. **Per-flag** — iterate ALL six `CAPABILITY_META` entries; `true` renders
 *    the coloured capability icon, `false` renders the same icon desaturated
 *    plus a diagonal slash (`selector-cap-icon--unsupported`).
 *
 * Tooltips are composed from `CAPABILITY_META.labelKey` + a state suffix key,
 * interpolated as `{cap}`. Reuses `CAPABILITY_META` as the single source of
 * truth for icons, colours, and labels (do not redefine).
 */
export const CapabilityIcons: Component<CapabilityIconsProps> = (props) => {
  const { t } = useI18n()

  return (
    <Show
      when={!isWholeRowUnknown(props.capabilities)}
      fallback={
        <span
          class="selector-cap-unknown-chip"
          role="img"
          aria-label={t("modelSelector.capability.unknown.title")}
          title={t("modelSelector.capability.unknown.title")}
        >
          <Info class="w-3 h-3" />
          <span class="selector-cap-unknown-chip-label">
            {t("modelSelector.capability.unknown.label")}
          </span>
        </span>
      }
    >
      <div class="selector-cap-icons">
        <For each={CAPABILITY_META}>
          {(cap) => {
            const state = () => classifyCapabilityState(props.capabilities, cap.key)
            const tooltip = () => {
              const capLabel = t(cap.labelKey)
              const stateKey =
                state() === "supported"
                  ? "modelSelector.capability.supported"
                  : "modelSelector.capability.unsupported"
              return t(stateKey, { cap: capLabel })
            }
            const Icon = cap.icon
            const isUnsupported = () => state() === "unsupported"
            return (
              <span
                class={`selector-cap-icon${isUnsupported() ? " selector-cap-icon--unsupported" : ""}`}
                title={tooltip()}
                aria-label={tooltip()}
              >
                <Icon
                  class="w-3.5 h-3.5"
                  style={{
                    color: isUnsupported() ? "var(--text-muted)" : cap.color,
                    opacity: isUnsupported() ? 0.45 : 0.7,
                  }}
                />
              </span>
            )
          }}
        </For>
      </div>
    </Show>
  )
}

export default CapabilityIcons
