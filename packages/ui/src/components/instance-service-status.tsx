import { For, Show, createMemo, createSignal, type Component } from "solid-js"
import Switch from "@suid/material/Switch"
import type { Instance } from "../types/instance"
import { useOptionalInstanceMetadataContext } from "../lib/contexts/instance-metadata-context"
import { useI18n } from "../lib/i18n"
import { getLogger } from "../lib/logger"
import { parseMcpStatus, type ParsedMcpServer } from "../lib/model-sync/mcp-status"
import {
  resolveServiceStatus,
  serviceStatusMessageKey,
  type ServiceSection,
} from "./instance-service-status-state"

const log = getLogger("session")

interface InstanceServiceStatusProps {
  sections?: ServiceSection[]
  showSectionHeadings?: boolean
  class?: string
  initialInstance?: Instance
}

const InstanceServiceStatus: Component<InstanceServiceStatusProps> = (props) => {
  const { t } = useI18n()
  const metadataContext = useOptionalInstanceMetadataContext()
  const instance = metadataContext?.instance ?? (() => {
    if (props.initialInstance) {
      return props.initialInstance
    }
    throw new Error("InstanceServiceStatus requires InstanceMetadataProvider or initialInstance prop")
  })
  const isLoading = metadataContext?.isLoading ?? (() => false)
  const refreshMetadata = metadataContext?.refreshMetadata ?? (async () => Promise.resolve())
  const sections = createMemo<ServiceSection[]>(() => props.sections ?? ["lsp", "mcp", "plugins"])
  const includeLsp = createMemo(() => sections().includes("lsp"))
  const includeMcp = createMemo(() => sections().includes("mcp"))
  const includePlugins = createMemo(() => sections().includes("plugins"))
  const showHeadings = () => props.showSectionHeadings !== false

  const metadataAccessor = metadataContext?.metadata ?? (() => instance().metadata)
  const metadata = createMemo(() => metadataAccessor())

  const lspServers = createMemo(() => metadata()?.lspStatus ?? [])
  const mcpServers = createMemo(() => parseMcpStatus(metadata()?.mcpStatus ?? undefined))
  const plugins = createMemo(() => metadata()?.plugins ?? [])

  // Three-state decision per section: loading / populated / no-workspace.
  // `resolveServiceStatus` lives in a pure module so it is unit-testable
  // (AC-4); "no workspace" wins over "loading" so a dead engine never
  // keeps spinning on the perpetual "Loading…" text.
  const lspState = createMemo(() => resolveServiceStatus({ isLoading: isLoading(), metadata: metadata() }))
  const mcpState = createMemo(() => resolveServiceStatus({ isLoading: isLoading(), metadata: metadata() }))
  const pluginsState = createMemo(() => resolveServiceStatus({ isLoading: isLoading(), metadata: metadata() }))


  const [pendingMcpActions, setPendingMcpActions] = createSignal<Record<string, "connect" | "disconnect">>({})

  const setPendingMcpAction = (name: string, action?: "connect" | "disconnect") => {
    setPendingMcpActions((prev) => {
      const next = { ...prev }
      if (action) next[name] = action
      else delete next[name]
      return next
    })
  }

  const toggleMcpServer = async (serverName: string, shouldEnable: boolean) => {
    const client = instance().client
    if (!client?.mcp) return
    const action: "connect" | "disconnect" = shouldEnable ? "connect" : "disconnect"
    setPendingMcpAction(serverName, action)
    try {
      if (shouldEnable) {
        await client.mcp.connect({ name: serverName })
      } else {
        await client.mcp.disconnect({ name: serverName })
      }
      await refreshMetadata()
    } catch (error) {
      log.error("Failed to toggle MCP server", { serverName, action, error })
    } finally {
      setPendingMcpAction(serverName)
    }
  }

  const renderEmptyState = (message: string) => (
    <p class="text-[11px] text-secondary italic" role="status">
      {message}
    </p>
  )

  const renderLspSection = () => (
    <section class="space-y-1.5">
      <Show when={showHeadings()}>
        <div class="text-xs font-medium text-muted uppercase tracking-wide">
          {t("instanceServiceStatus.sections.lsp")}
        </div>
      </Show>
      <Show
        when={lspState() === "populated" && lspServers().length > 0}
        fallback={renderEmptyState(t(serviceStatusMessageKey("lsp", lspState())))}
      >
        <div class="space-y-1.5">
          <For each={lspServers()}>
            {(server) => (
              <div class="px-2 py-1.5 rounded border bg-surface-secondary border-base">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex flex-col flex-1 min-w-0">
                    <span class="text-xs text-primary font-medium truncate">{server.name ?? server.id}</span>
                    <span class="text-[11px] text-secondary truncate" title={server.root}>
                      {server.root}
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5 flex-shrink-0 text-xs text-secondary">
                    <div class={`status-dot ${server.status === "connected" ? "ready animate-pulse" : "error"}`} />
                    <span>
                      {server.status === "connected"
                        ? t("instanceServiceStatus.lsp.status.connected")
                        : t("instanceServiceStatus.lsp.status.error")}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  )

  const renderMcpSection = () => (
    <section class="space-y-1.5">
      <Show when={showHeadings()}>
        <div class="text-xs font-medium text-muted uppercase tracking-wide">
          {t("instanceServiceStatus.sections.mcp")}
        </div>
      </Show>
      <Show
        when={mcpState() === "populated" && mcpServers().length > 0}
        fallback={renderEmptyState(t(serviceStatusMessageKey("mcp", mcpState())))}
      >
        <div class="space-y-1.5">
          <For each={mcpServers()}>
            {(server) => {
              const pendingAction = () => pendingMcpActions()[server.name]
              const isPending = () => Boolean(pendingAction())
              const isRunning = () => server.status === "running"
              const switchDisabled = () => isPending() || !instance().client
              const statusDotClass = () => {
                if (isPending()) return "status-dot animate-pulse"
                if (server.status === "running") return "status-dot ready animate-pulse"
                if (server.status === "error") return "status-dot error"
                return "status-dot stopped"
              }
              const statusDotStyle = () => (isPending() ? { background: "var(--status-warning)" } : undefined)
              return (
                <div class="px-2 py-1.5 rounded border bg-surface-secondary border-base">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs text-primary font-medium truncate">{server.name}</span>
                      <div class="flex items-center gap-3 flex-shrink-0">
                        <div class="flex items-center gap-1.5 text-xs text-secondary">
                          <Show when={isPending()}>
                            <svg class="animate-spin h-3 w-3" fill="none" viewBox="0 0 24 24">
                              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                              <path
                                class="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                              />
                            </svg>
                          </Show>
                          <div class={statusDotClass()} style={statusDotStyle()} />
                        </div>
                        <div class="flex items-center gap-1.5">
                          <Switch
                            checked={isRunning()}
                            disabled={switchDisabled()}
                            color="success"
                            size="small"
                            inputProps={{ "aria-label": t("instanceServiceStatus.mcp.toggleAriaLabel", { name: server.name }) }}
                            onChange={(_, checked) => {
                              if (switchDisabled()) return
                              void toggleMcpServer(server.name, Boolean(checked))
                            }}
                          />
                        </div>
                      </div>

                  </div>
                  <Show when={server.error}>
                    {(error) => (
                      <div class="text-[11px] mt-1 break-words" style={{ color: "var(--status-error)" }}>
                        {error()}
                      </div>
                    )}
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </section>
  )

  const renderPluginsSection = () => (
    <section class="space-y-1.5">
      <Show when={showHeadings()}>
        <div class="text-xs font-medium text-muted uppercase tracking-wide">
          {t("instanceServiceStatus.sections.plugins")}
        </div>
      </Show>
      <Show
        when={pluginsState() === "populated" && plugins().length > 0}
        fallback={renderEmptyState(t(serviceStatusMessageKey("plugins", pluginsState())))}
      >
        <div class="space-y-1.5">
          <For each={plugins()}>
            {(plugin) => (
              <div class="px-2 py-1.5 rounded border bg-surface-secondary border-base">
                <div class="text-xs text-primary font-medium break-words whitespace-normal">{plugin}</div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  )

  return (
    <div class={props.class}>
      <Show when={includeLsp()}>{renderLspSection()}</Show>
      <Show when={includeMcp()}>{renderMcpSection()}</Show>
      <Show when={includePlugins()}>{renderPluginsSection()}</Show>
    </div>
  )
}

export default InstanceServiceStatus
