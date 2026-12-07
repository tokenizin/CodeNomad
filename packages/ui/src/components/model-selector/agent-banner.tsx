import { For, Show, createMemo, createSignal, type Component } from "solid-js"
import { Plug, ChevronDown, CheckCircle, XCircle } from "lucide-solid"

import { useI18n } from "../../lib/i18n"
import type { ParsedMcpServer } from "../../lib/model-sync/mcp-status"
import { connectedMcpServers, failedMcpServers } from "../../lib/model-sync/mcp-status"
import {
  composeBannerSummary,
  hasFailedMcpServers,
} from "../../lib/model-sync/agent-banner-summary"

/**
 * Props for {@link AgentPluginMcpBanner}.
 *
 * The banner is a **pure presentational** component (SCR-2026-12-05-001 §2.5,
 * AC-7). It receives agent/workspace state only — never `model.capabilities`,
 * the selected model id, or any per-model field. The parent derives these once
 * per provider fetch and passes them in; the banner does not subscribe to any
 * store.
 *
 * `onSuppressClose` is the Combobox close-suppression callback
 * (`preventListboxPress` from `model-selector.tsx`). The banner calls it on
 * pointer/mouse down and on click so toggling the banner does not close the
 * picker popover (UI_NOTES §2.6).
 */
export interface AgentPluginMcpBannerProps {
  agentName: string
  plugins: readonly string[]
  mcpServers: readonly ParsedMcpServer[]
  onSuppressClose?: (event: PointerEvent | MouseEvent | KeyboardEvent) => void
}

/**
 * Agent + workspace-scoped plugin/MCP banner (SCR-2026-12-05-001 §2, AC-7).
 *
 * Collapsed: a single slim summary line
 * (`Agent {agent} · {plugins} · {mcp}`) with a leading `Plug` and a trailing
 * chevron. Expanded: two stacked sublists (Plugins, MCP servers) with
 * connected (✓) / failed (✗) rows and a static `Tracked in SCR-2026-12-05-002`
 * annotation when failures exist.
 *
 * The banner is informational only (R7 mitigation): no retry button, no
 * refresh button, no tight poll. It re-renders when the parent passes fresh
 * props (on provider fetch).
 */
export const AgentPluginMcpBanner: Component<AgentPluginMcpBannerProps> = (props) => {
  const { t } = useI18n()
  const [expanded, setExpanded] = createSignal(false)
  const panelId = "selector-agent-banner-panel"

  const summary = createMemo(() =>
    composeBannerSummary(
      { agentName: props.agentName, plugins: props.plugins, mcpServers: props.mcpServers },
      t,
    ),
  )
  const connected = createMemo(() => connectedMcpServers(props.mcpServers))
  const failed = createMemo(() => failedMcpServers(props.mcpServers))
  const showFailedRef = createMemo(() => hasFailedMcpServers(props.mcpServers))

  const toggle = () => setExpanded((prev) => !prev)

  const handleClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    props.onSuppressClose?.(event)
    toggle()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    event.stopPropagation()
    props.onSuppressClose?.(event)
    toggle()
  }

  const mcpHeader = createMemo(() => {
    if (showFailedRef()) {
      return t("modelSelector.agentBanner.mcp.header", {
        connected: connected().length,
        failed: failed().length,
      })
    }
    return t("modelSelector.agentBanner.mcp.header.allConnected", {
      connected: connected().length,
    })
  })

  return (
    <div class="selector-agent-banner">
      <div
        class="selector-agent-banner-toggle"
        role="button"
        tabindex="0"
        aria-expanded={expanded()}
        aria-controls={panelId}
        aria-label={t("modelSelector.agentBanner.toggle.ariaLabel")}
        onPointerDown={props.onSuppressClose}
        onMouseDown={props.onSuppressClose}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        <Plug class="w-3.5 h-3.5 selector-agent-banner-icon" />
        <span class="selector-agent-banner-summary">{summary()}</span>
        <ChevronDown class="w-3 h-3 selector-agent-banner-chevron" data-expanded={expanded()} />
      </div>

      <Show when={expanded()}>
        <div class="selector-agent-banner-panel" id={panelId}>
          <Show when={props.plugins.length > 0}>
            <div class="selector-agent-banner-subhead">
              {t("modelSelector.agentBanner.plugins.header", { count: props.plugins.length })}
            </div>
            <div class="selector-agent-banner-plugins">
              <For each={props.plugins}>
                {(plugin) => <code class="selector-agent-banner-plugin-name">{plugin}</code>}
              </For>
            </div>
          </Show>

          <Show when={props.mcpServers.length > 0}>
            <div class="selector-agent-banner-subhead">{mcpHeader()}</div>
            <ul class="selector-agent-banner-mcp-list">
              <For each={props.mcpServers}>
                {(server) => (
                  <li
                    class="selector-agent-banner-mcp-row"
                    title={
                      server.status === "error"
                        ? t("modelSelector.agentBanner.mcp.failed", { server: server.name })
                        : t("modelSelector.agentBanner.mcp.connected", { server: server.name })
                    }
                  >
                    <Show
                      when={server.status === "running"}
                      fallback={
                        <XCircle class="w-3 h-3" style={{ color: "var(--status-error)" }} />
                      }
                    >
                      <CheckCircle class="w-3 h-3" style={{ color: "var(--status-success)" }} />
                    </Show>
                    <span class="selector-agent-banner-mcp-name">{server.name}</span>
                  </li>
                )}
              </For>
            </ul>
            <Show when={showFailedRef()}>
              <p class="selector-agent-banner-failed-ref">
                {t("modelSelector.agentBanner.mcp.failedRef")}
              </p>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export default AgentPluginMcpBanner
