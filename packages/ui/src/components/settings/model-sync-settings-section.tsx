import { Button } from "@kobalte/core/button"
import {
  createEffect,
  createSignal,
  onMount,
  onCleanup,
  type Component,
  type JSX,
  createMemo,
  For,
  Show,
} from "solid-js"
import { Cpu, Monitor, RefreshCw, Terminal, Image, Brain, Music, AlertCircle, AlertTriangle, CheckCircle, Info, Globe, Star, KeyRound, Clock, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-solid"

import { useI18n, type TranslateParams } from "../../lib/i18n"
import {
  inconclusiveKind,
  providerGroups,
  rowsFromSyncResults,
  rowKey,
  statusKind,
  type CapabilityKey,
  type ModelSyncFilter,
  type ProviderGroup,
  type SyncedModelRow,
} from "../../lib/model-sync/filter-models"
import { createModelSyncApi, type ModelSyncApi } from "../../lib/model-sync/api"
import { errorTypeOf, type ErrorType } from "../../lib/model-sync/error-type"
import {
  EMPTY_SELECTION,
  pruneSelection,
  selectedRows,
  selectionState,
  toggleKey,
  toggleRows,
  type Selection,
} from "../../lib/model-sync/selection"
import { ModelSyncBulkBar } from "./model-sync-bulk-bar"
import {
  allGroupsCollapsed,
  collapseGroups,
  emptyProviderNotes,
  expandGroups,
  toggleCollapsed,
  type EmptyProviderNote,
} from "../../lib/model-sync/provider-groups"
import { testRequestFor } from "../../lib/model-sync/test-request"
import { ModelSyncFiltersBar } from "./model-sync-filters-bar"
import { CAPABILITY_META } from "./model-sync-capabilities"

type ModelSyncStatus = "idle" | "syncing" | "testing" | "syncComplete" | "syncError"
type Translate = (key: string, params?: TranslateParams) => string

// Type labels for the source/type icons. Unrecognized sources use the "custom" label.
const TYPE_LABEL_KEYS: Record<string, string> = {
  star: "settings.section.modelSync.type.star",
  code: "settings.section.modelSync.type.code",
  voice: "settings.section.modelSync.type.voice",
  image: "settings.section.modelSync.type.image",
  agent: "settings.section.modelSync.type.agent",
}

// ModelIcon component that shows provider label + category icon
function ModelIcon({ providerName, type, t }: { providerName?: string; type?: string; t: Translate }) {
  const label = providerName || t("settings.section.modelSync.provider")
  const categoryInfo = type
    ? { icon: Info, title: type }
    : { icon: Info, title: t("settings.section.modelSync.modelIcon.unknown") }

  return (
    <span class="flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium text-gray-400">
      <span title={label} class="text-xs opacity-70">
        {label.split("")[0]}
      </span>
      <span title={categoryInfo.title}>
        <categoryInfo.icon class="w-3 h-3" />
      </span>
    </span>
  )
}

export const ModelSyncSettingsSection: Component = () => {
  const { t } = useI18n()
  const [status, setStatus] = createSignal<ModelSyncStatus>("idle")
  const [lastSync, setLastSync] = createSignal<number | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [testSummary, setTestSummary] = createSignal<string | null>(null)
  const [models, setModels] = createSignal<SyncedModelRow[]>([])
  const [searchQuery, setSearchQuery] = createSignal<string>("")
  const [selectedFilter, setSelectedFilter] = createSignal<ModelSyncFilter>("all")
  const [selectedProvider, setSelectedProvider] = createSignal<string | null>(null)
  const [selectedCapabilities, setSelectedCapabilities] = createSignal<CapabilityKey[]>([])
  const toggleCapability = (capability: CapabilityKey) =>
    setSelectedCapabilities((current) =>
      current.includes(capability) ? current.filter((c) => c !== capability) : [...current, capability],
    )
  // Status / error-type facet chips (multi-select; OR within a facet, AND across filters).
  const [selectedStatuses, setSelectedStatuses] = createSignal<string[]>([])
  const [selectedErrorTypes, setSelectedErrorTypes] = createSignal<ErrorType[]>([])
  const toggleIn = <T,>(current: T[], value: T): T[] =>
    current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  // Row selection (keys survive poll refreshes) for bulk test / remove.
  const [selection, setSelection] = createSignal<Selection>(EMPTY_SELECTION)
  // Test-details dialog: the row whose details are open (null = closed).
  const [detailsRow, setDetailsRow] = createSignal<SyncedModelRow | null>(null)
  // Provider groups the user has collapsed. Absent = expanded, so a provider
  // that appears after a re-sync starts open. Independent of the model rows, so
  // the 5s poll refresh never resets it.
  const [collapsedProviders, setCollapsedProviders] = createSignal<ReadonlySet<string>>(new Set())
  const isCollapsed = (providerId: string) => collapsedProviders().has(providerId)
  // Providers whose sync returned no models. They have no rows, so without this
  // they would silently disappear from the table.
  const [emptyProviders, setEmptyProviders] = createSignal<EmptyProviderNote[]>([], {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  })

  // Drop selected keys whose rows disappeared (removed, or gone after a refresh).
  createEffect(() => {
    const rows = models()
    setSelection((current) => pruneSelection(current, rows))
  })

  const modelSyncApi: ModelSyncApi = createModelSyncApi({ fetchImpl: (input, init) => fetch(input, init) })

  // Providers that currently have synced models (drives the provider filter).
  // REOPEN-AC-1: stable equality prevents option DOM churn/reset on poll refresh.
  const providerOptions = createMemo(
    () => {
      const byId = new Map<string, string>()
      for (const m of models()) byId.set(m.providerId, m.providerName)
      return Array.from(byId.entries()).map(([value, label]) => ({ value, label }))
    },
    [] as Array<{ value: string; label: string }>,
    {
      equals: (a, b) =>
        a.length === b.length && a.every((opt, i) => opt.value === b[i]?.value && opt.label === b[i]?.label),
    },
  )

  const handleClearFilters = () => {
    setSearchQuery("")
    setSelectedFilter("all")
    setSelectedProvider(null)
    setSelectedCapabilities([])
    setSelectedStatuses([])
    setSelectedErrorTypes([])
  }

  const rowsSignature = (rows: SyncedModelRow[]) =>
    rows
      .map(
        (r) =>
          `${r.providerId}/${r.modelId}:${r.status}:${r.lastTested ?? ""}:${r.contextWindow}:${r.type}:${r.errorDetails ?? ""}`,
      )
      .join("|")

  const ensureProviderSelection = (rows: SyncedModelRow[]) => {
    const selected = selectedProvider()
    if (!selected) return
    const exists = rows.some((r) => r.providerId === selected)
    if (!exists) {
      // REOPEN-AC-1: provider disappeared from refreshed data — clear explicitly.
      setSelectedProvider(null)
    }
  }

  const loadCached = async () => {
    try {
      const data = await modelSyncApi.getCachedModels()
      const cachedRows = rowsFromSyncResults(data.results)
      setEmptyProviders(emptyProviderNotes(data.results))
      if (cachedRows.length > 0) {
        // REOPEN-AC-1: avoid unnecessary signal churn so poll refresh does not reset UI state.
        if (rowsSignature(cachedRows) !== rowsSignature(models())) {
          setModels(cachedRows)
        }
        ensureProviderSelection(cachedRows)
      }
    } catch {
      // Non-fatal — keep current table
    }
  }

  // Load cached results on mount, then poll every 5 seconds.
  // Polling pauses during sync/test so it doesn't overwrite in-flight rows.
  onMount(() => {
    void loadCached()
    const interval = setInterval(() => {
      if (status() === "idle") void loadCached()
    }, 5_000)
    onCleanup(() => clearInterval(interval))
  })

  const handleSyncModels = async () => {
    setStatus("syncing")
    setError(null)
    setModels([])
    try {
      const data = await modelSyncApi.syncModels({ providers: [] })
      const syncedRows = rowsFromSyncResults(data.results)
      setEmptyProviders(emptyProviderNotes(data.results))
      setModels(syncedRows)
      ensureProviderSelection(syncedRows)
      setStatus("syncComplete")
      setLastSync(Date.now())

      // Dispatch event so model selector re-fetches providers with merged sync data
      window.dispatchEvent(new CustomEvent("model-sync-complete"))

      // Also persist synced models to opencode.json config
      try {
        await modelSyncApi.persist()
      } catch {
        // Non-fatal — persistence to config is best-effort
      }

      setTimeout(() => setStatus("idle"), 2000)
    } catch (e: unknown) {
      const err = e as Error
      setStatus("syncError")
      setError(err.message || t("settings.section.modelSync.syncError"))
      setTimeout(() => setStatus("idle"), 3000)
    }
  }

  const handleClearCache = async () => {
    try {
      await modelSyncApi.clearCache()
      setLastSync(Date.now())
    } catch (e: unknown) {
      const err = e as Error
      setError(err.message || t("settings.section.modelSync.clearCacheFailed"))
    }
  }

  // Test every row, or only `targets` (the selected rows).
  const handleTestModels = async (targets?: SyncedModelRow[]) => {
    const snapshot = models()
    const toTest = targets ?? snapshot
    if (toTest.length === 0) return
    setStatus("testing")
    setError(null)
    setTestSummary(null)
    const testKeys = new Set(toTest.map((m) => rowKey(m.providerId, m.modelId)))
    // Show the tested rows as "testing" while the batch runs
    setModels(snapshot.map((m) => (testKeys.has(rowKey(m.providerId, m.modelId)) ? { ...m, status: "testing" } : m)))
    try {
      // API keys are resolved server-side from env; none are sent from here
      const tests = toTest.map((m) => ({
        providerId: m.providerId,
        modelId: m.modelId,
        timeoutMs: 15000,
      }))
      const data = await modelSyncApi.testModels({ tests, concurrency: Math.min(3, tests.length) })

      // Results come back in completion order, so match by provider/model, not index
      const byKey = new Map<string, any>()
      for (const r of data.results) byKey.set(rowKey(r.providerId, r.modelId), r)

      // Drop models the server removed (provider returned 404/410, or the model
      // is unsupported by the provider: batch-only, BYOK, privacy-blocked, retired)
      const removedCount = snapshot.filter((m) => byKey.get(rowKey(m.providerId, m.modelId))?.removed).length
      const updated = snapshot
        .filter((m) => !byKey.get(rowKey(m.providerId, m.modelId))?.removed)
        .map((m) => {
          const r = byKey.get(rowKey(m.providerId, m.modelId))
          if (!r) return m
          return {
            ...m,
            status: r.status,
            lastTested: r.testedAt ?? Date.now(),
            errorDetails: r.status === "available" ? undefined : r.errorDetails,
          }
        })

      setModels(updated)
      ensureProviderSelection(updated)

      // Count only the rows this run tested
      const counts = { available: 0, noCredits: 0, error: 0, noKey: 0, notVerified: 0 }
      for (const m of updated) {
        const r = byKey.get(rowKey(m.providerId, m.modelId))
        if (!r) continue
        if (r.status === "available") counts.available++
        else if (r.status === "insufficient_funds") counts.noCredits++
        else if (r.status === "error") counts.error++
        else if (inconclusiveKind(r.errorDetails) === "key") counts.noKey++
        else counts.notVerified++
      }
      const parts = [t("settings.section.modelSync.summary.available", { count: counts.available })]
      if (counts.noKey) parts.push(t("settings.section.modelSync.summary.noKey", { count: counts.noKey }))
      if (counts.noCredits) parts.push(t("settings.section.modelSync.summary.noCredits", { count: counts.noCredits }))
      if (counts.error) parts.push(t("settings.section.modelSync.summary.error", { count: counts.error }))
      if (counts.notVerified) parts.push(t("settings.section.modelSync.summary.notVerified", { count: counts.notVerified }))
      setTestSummary(`${t("settings.section.modelSync.summary.tested", { count: byKey.size })} · ${parts.join(" · ")}`)

      // Statuses are saved on the server now; let the model selector refresh
      window.dispatchEvent(new CustomEvent("model-sync-complete"))
      if (removedCount > 0) {
        setError(t("settings.section.modelSync.sync.removed", { count: removedCount }))
      }
    } catch (e: unknown) {
      const err = e as Error
      setModels(snapshot) // restore previous statuses
      setError(t("settings.section.modelSync.testFailed", { message: err.message || t("settings.section.modelSync.unknownError") }))
    } finally {
      setStatus("idle")
    }
  }

  // Remove the selected models from the list. Persisted server-side (removed
  // list + opencode.json), so re-syncs and the model picker no longer include them.
  const handleRemoveSelected = async () => {
    const targets = selectedRows(selection(), models())
    if (targets.length === 0) return
    setStatus("testing") // reuse the busy state: disables the other actions
    setError(null)
    setTestSummary(null)
    try {
      const result = await modelSyncApi.removeModels({
        models: targets.map((m) => ({ providerId: m.providerId, modelId: m.modelId })),
      })
      const gone = new Set(targets.map((m) => rowKey(m.providerId, m.modelId)))
      const remaining = models().filter((m) => !gone.has(rowKey(m.providerId, m.modelId)))
      setModels(remaining)
      setSelection(EMPTY_SELECTION)
      ensureProviderSelection(remaining)
      setTestSummary(t("settings.section.modelSync.bulk.removed", { count: result.removed + result.alreadyRemoved }))
      // The picker re-fetches providers and now skips the removed models
      window.dispatchEvent(new CustomEvent("model-sync-complete"))
    } catch (e: unknown) {
      const err = e as Error
      setError(
        t("settings.section.modelSync.bulk.removeFailed", {
          message: err.message || t("settings.section.modelSync.unknownError"),
        }),
      )
    } finally {
      setStatus("idle")
    }
  }

  // Test a single model by provider/model ID. "unknown" rows are testable —
  // that is exactly the state we want to resolve.
  const testSingleModel = async (model: SyncedModelRow) => {
    setStatus("testing")
    setError(null)
    try {
      await modelSyncApi.testModel({ providerId: model.providerId, modelId: model.modelId, timeoutMs: 15000 })

      // Refresh the cached models so the tested row's status updates immediately.
      await loadCached()
      window.dispatchEvent(new CustomEvent("model-sync-complete"))

      setStatus("idle")
    } catch (e: unknown) {
      const err = e as Error
      setError(t("settings.section.modelSync.testFailed", { message: err.message || t("settings.section.modelSync.unknownError") }))
      setStatus("idle")
    }
  }

  const capabilityIcons = (caps: SyncedModelRow["capabilities"]) => {
    const enabled = CAPABILITY_META.filter((cap) => caps?.[cap.key])
    if (enabled.length === 0) return <span class="text-muted-foreground text-xs">—</span>

    return (
      <div class="flex items-center gap-1">
        {enabled.map((cap) => (
          <span class="relative" title={t(cap.labelKey)}>
            <cap.icon class="w-3.5 h-3.5 opacity-80 hover:opacity-100 transition-opacity" style={{ color: cap.color }} />
          </span>
        ))}
      </div>
    )
  }

  const testModelButton = (model: SyncedModelRow) => {
    const isTesting = model.status === "testing"
    return (
      <Button
        class="selector-button selector-button-tertiary text-xs"
        disabled={isTesting}
        title={t("settings.section.modelSync.testModel.tooltip")}
        onClick={() => void testSingleModel(model)}
      >
        {isTesting ? (
          <span class="spinner spinner-tiny mr-1" />
        ) : (
          <RefreshCw class="w-3 h-3" />
        )}
        {isTesting ? t("settings.section.modelSync.status.testing") : t("settings.section.modelSync.testModel")}
      </Button>
    )
  }

  const statusBadgeColor = (modelStatus: string) => {
    const colors: Record<string, string> = {
      available: "text-green-400 bg-green-400/10",
      insufficient_funds: "text-yellow-400 bg-yellow-400/10",
      error: "text-red-400 bg-red-400/10",
      testing: "text-blue-400 bg-blue-400/10 animate-pulse",
    }
    return colors[modelStatus] || "text-gray-400 bg-gray-400/10"
  }

  // Status icon component - shows appropriate icon for each status, displays error details visibly
  function StatusIcon({ status, errorDetails }: { status?: string; errorDetails?: string }) {
    if (!status) return null

    // Tested, but the result says nothing about the model (no key, timeout,
    // unreachable). Still selectable, so grey; the icon says what to fix.
    const kind = status === "unknown" ? inconclusiveKind(errorDetails) : null
    if (kind) {
      const Icon = kind === "key" ? KeyRound : kind === "timeout" ? Clock : Info
      return (
        <span class="flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium text-gray-400 bg-gray-400/10" title={errorDetails}>
          <Icon class="w-3 h-3" />
          {kind === "key" ? t("settings.section.modelSync.status.needsKey") : t("settings.section.modelSync.status.notVerified")}
        </span>
      )
    }

    // Definite, actionable failures that deserve their own badge instead of the
    // generic "Insufficient funds" / "Error": period allowance used up, or a
    // model the provider only serves through its own desktop app.
    const special = errorTypeOf({ status, errorDetails })
    if (special === "usage_limit" || special === "desktop_only") {
      const Icon = special === "usage_limit" ? Clock : Monitor
      const label =
        special === "usage_limit"
          ? t("settings.section.modelSync.status.limitReached")
          : t("settings.section.modelSync.status.desktopOnly")
      return (
        <span class="flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium text-orange-400 bg-orange-400/10" title={errorDetails}>
          <Icon class="w-3 h-3" />
          {label}
        </span>
      )
    }

    const configs = {
      available: {
        icon: CheckCircle,
        color: "text-green-400 bg-green-400/10",
        title: errorDetails || t("settings.section.modelSync.status.available"),
        label: t("settings.section.modelSync.status.available"),
      },
      insufficient_funds: {
        icon: AlertTriangle,
        color: "text-yellow-400 bg-yellow-400/10",
        title: errorDetails || t("settings.section.modelSync.status.insufficientFunds"),
        label: t("settings.section.modelSync.status.insufficientFunds"),
      },
      error: {
        icon: AlertCircle,
        color: "text-red-400 bg-red-400/10",
        title: errorDetails || t("settings.section.modelSync.status.error"),
        label: t("settings.section.modelSync.status.error"),
      },
      testing: {
        icon: Cpu,
        color: "text-blue-400 bg-blue-400/10 animate-pulse",
        title: t("settings.section.modelSync.status.testing"),
        label: t("settings.section.modelSync.status.testing"),
      },
      unknown: {
        icon: Info,
        color: "text-gray-400 bg-gray-400/10",
        title: errorDetails || t("settings.section.modelSync.status.unknown"),
        label: t("settings.section.modelSync.status.unknown"),
      },
    }

    const config = configs[status as keyof typeof configs]
    if (!config) return null

    const Icon = config.icon
    return (
      <span
        class={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${config.color}`}
        title={config.title}
      >
        <Icon class="w-3 h-3" />
        {config.label}
      </span>
    )
  }

  // Type icon component with generic fallback for unrecognized source values
  function TypeIcon({ type }: { type?: string }) {
    if (!type) return null

    const typeConfigs: Record<string, { icon: any; title: string; color: string }> = {
      star: { icon: Star, title: t(TYPE_LABEL_KEYS.star), color: "text-yellow-400" },
      code: { icon: Globe, title: t(TYPE_LABEL_KEYS.code), color: "text-blue-400" },
      voice: { icon: Music, title: t(TYPE_LABEL_KEYS.voice), color: "text-pink-400" },
      image: { icon: Image, title: t(TYPE_LABEL_KEYS.image), color: "text-green-400" },
      agent: { icon: Brain, title: t(TYPE_LABEL_KEYS.agent), color: "text-orange-400" },
    }

    // Generic fallback for unrecognized source values
    const fallback: { icon: any; title: string; color: string } = {
      icon: Info,
      title: t("settings.section.modelSync.type.custom"),
      color: "text-gray-500",
    }

    const config = typeConfigs[type.toLowerCase()] || fallback
    const Icon = config.icon
    return (
      <span
        class={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${config.color}`}
        title={config.title}
      >
        <Icon class="w-3 h-3" />
      </span>
    )
  }

  // Group models by provider for display, with search/filter applied (pure module; P0-a/P0-b fixed)
  const visibleGroups = createMemo<ProviderGroup[]>(() =>
    providerGroups(models(), {
      search: searchQuery(),
      filter: selectedFilter(),
      providerId: selectedFilter() === "provider" ? selectedProvider() : null,
      capabilities: selectedCapabilities(),
      statusQuery: selectedFilter() === "status" ? searchQuery() : undefined,
      statuses: selectedStatuses(),
      errorTypes: selectedErrorTypes(),
    }),
  )
  const visibleModels = createMemo(() => visibleGroups().flatMap((group) => group.models))

  // Selection derived views (header checkbox acts on the visible rows only)
  const headerState = createMemo(() => selectionState(selection(), visibleModels()))
  const hiddenSelectedCount = createMemo(
    () => selection().size - selectedRows(selection(), visibleModels()).length,
  )
  const isBusy = () => status() !== "idle"

  // Keep the open details dialog in sync with refreshed rows (poll updates
  // status/errorDetails; the dialog reads the freshest record by key).
  const activeDetails = createMemo(() => {
    const row = detailsRow()
    if (!row) return null
    return models().find((m) => rowKey(m.providerId, m.modelId) === rowKey(row.providerId, row.modelId)) ?? row
  })

  const statusLabel = (status: string | undefined) => {
    const keys: Record<string, string> = {
      available: "settings.section.modelSync.status.available",
      insufficient_funds: "settings.section.modelSync.status.insufficientFunds",
      error: "settings.section.modelSync.status.error",
      testing: "settings.section.modelSync.status.testing",
      unknown: "settings.section.modelSync.status.unknown",
      key: "settings.section.modelSync.status.needsKey",
      timeout: "settings.section.modelSync.status.notVerified",
      other: "settings.section.modelSync.status.notVerified",
    }
    return status ? t(keys[status] ?? "settings.section.modelSync.status.unknown") : t("settings.section.modelSync.status.unknown")
  }

  const testRequestJson = (model: SyncedModelRow) => JSON.stringify(testRequestFor(model), null, 2)

  // Recommendation text comes from the server result when cached; otherwise a
  // local mapping from the status kind keeps the dialog useful after reload.
  const recommendationsFor = (model: SyncedModelRow): string[] => {
    const special = errorTypeOf(model)
    if (special === "usage_limit") {
      return ["The daily/weekly/monthly allowance for this key or plan is used up. Wait for the limit to reset, upgrade the plan, or switch to another key or provider."]
    }
    if (special === "desktop_only") {
      return ["The provider only serves this model through its own desktop app, so it cannot be called from here. Use it in that app, or remove it from the model list."]
    }
    const kind = statusKind(model)
    const local: Record<string, string[]> = {
      key: [
        "Create or copy an API key in the provider console, then set it via the provider environment variable, provider.<id>.options.apiKey in opencode.json, or `opencode auth login`.",
      ],
      insufficient_funds: [
        "The provider account has no usable credits or quota. Top up or switch to a key with access to this model.",
      ],
      timeout: [
        "The provider did not answer within the timeout. For local providers verify the server is running (e.g. `ollama serve`), then raise the timeout and test again.",
      ],
      other: [
        "The result was inconclusive. Test again later; check the provider status page for outages.",
      ],
      error: ["The provider no longer offers this model or rejects it for this account. It is removed from the model list."],
    }
    return local[kind] ?? []
  }

  // Render recommendation text; turn bare URLs into links.
  const renderRecommendation = (rec: string, t: Translate): JSX.Element => {
    const urlMatch = rec.match(/https?:\/\/\S+/)
    if (!urlMatch) return rec
    const url = urlMatch[0]
    const before = rec.slice(0, urlMatch.index)
    const after = rec.slice((urlMatch.index ?? 0) + url.length)
    return (
      <>
        {before}
        <a href={url} target="_blank" rel="noreferrer noopener">{url}</a>
        {after}
      </>
    )
  }


  const toggleGroup = (providerId: string) => setCollapsedProviders((current) => toggleCollapsed(current, providerId))
  const allCollapsed = createMemo(() => allGroupsCollapsed(collapsedProviders(), visibleGroups()))
  const toggleAllGroups = () =>
    setCollapsedProviders((current) =>
      allGroupsCollapsed(current, visibleGroups()) ? expandGroups(current, visibleGroups()) : collapseGroups(current, visibleGroups()),
    )
  const modelCount = (count: number) =>
    t(count === 1 ? "settings.section.modelSync.group.count.one" : "settings.section.modelSync.group.count.other", { count })

  return (
    <div class="settings-section-stack">
      {/* Sync Controls Card */}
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
              disabled={status() === "syncing"}
              onClick={handleSyncModels}
            >
              {status() === "syncing" ? (
                <span class="spinner spinner-small" />
              ) : (
                <RefreshCw class="w-4 h-4 mr-2" />
              )}
              {t("settings.section.modelSync.syncButton")}
            </Button>

            <Button
              class="selector-button selector-button-secondary"
              disabled={status() !== "idle"}
              onClick={() => void handleTestModels()}
            >
              {t("settings.section.modelSync.testModelsButton")}
            </Button>

            <Button
              class="selector-button selector-button-secondary"
              disabled={status() !== "idle"}
              onClick={handleClearCache}
            >
              {t("settings.section.modelSync.clearCacheButton")}
            </Button>
          </div>

          {status() === "idle" && testSummary() && (
            <div class="settings-sync-status">
              <span>{testSummary()}</span>
            </div>
          )}

          {status() === "idle" && error() && (
            <div class="settings-sync-status">
              <span class="text-error">{error()}</span>
            </div>
          )}

          {status() !== "idle" && (
            <div class="settings-sync-status">
              {status() === "syncing" && <span>{t("settings.section.modelSync.syncing")}</span>}
              {status() === "syncComplete" && (
                <span>
                  {t("settings.section.modelSync.syncComplete")} {new Date(lastSync()!).toLocaleTimeString()}
                </span>
              )}
              {status() === "syncError" && (
                <span class="text-error">
                  {t("settings.section.modelSync.syncError")}: {error()}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Model List Card */}
      <div class="settings-card">
        <div class="settings-card-header">
          <div class="settings-card-heading-with-icon">
            <Terminal class="settings-card-heading-icon" />
            <div>
              <h3 class="settings-card-title">{t("settings.section.modelSync.modelTitle")}</h3>
              <p class="settings-card-subtitle">{t("settings.section.modelSync.modelSubtitle")}</p>
            </div>
          </div>
        </div>

        <div class="settings-card-content">
          {/* Render filters bar unconditionally so the search field and category filter are always available */}
          <ModelSyncFiltersBar
            rows={models()}
            searchQuery={searchQuery()}
            onSearchChange={setSearchQuery}
            filter={selectedFilter()}
            onFilterChange={setSelectedFilter}
            providerId={selectedProvider()}
            onProviderChange={setSelectedProvider}
            providerOptions={providerOptions()}
            selectedCapabilities={selectedCapabilities()}
            onToggleCapability={toggleCapability}
            selectedStatuses={selectedStatuses()}
            onToggleStatus={(value) => setSelectedStatuses((current) => toggleIn(current, value))}
            selectedErrorTypes={selectedErrorTypes()}
            onToggleErrorType={(value) => setSelectedErrorTypes((current) => toggleIn(current, value))}
          />

          {/* Bulk actions for the selected rows: test, or remove from the list */}
          <ModelSyncBulkBar
            selectedCount={selection().size}
            hiddenSelectedCount={hiddenSelectedCount()}
            busy={isBusy()}
            onTestSelected={() => void handleTestModels(selectedRows(selection(), models()))}
            onRemoveSelected={() => void handleRemoveSelected()}
            onClearSelection={() => setSelection(EMPTY_SELECTION)}
          />

          {/* Visually-hidden polite announcement of the visible result count (P2-b) */}
          <span class="model-sync-sr-only" role="status" aria-live="polite">
            {t("settings.section.modelSync.resultsAnnouncement", { count: visibleModels().length })}
          </span>

          {models().length === 0 && status() === "syncComplete" && (
            <p class="text-muted-foreground">{t("settings.section.modelSync.noModelsYet")}</p>
          )}

          {visibleGroups().length > 1 && (
            <div class="model-sync-groups-toolbar">
              <button type="button" class="selector-button selector-button-tertiary text-xs model-sync-groups-toggle-all" onClick={toggleAllGroups}>
                <Show when={allCollapsed()} fallback={<ChevronsDownUp class="w-3 h-3" />}>
                  <ChevronsUpDown class="w-3 h-3" />
                </Show>
                {allCollapsed() ? t("settings.section.modelSync.group.expandAll") : t("settings.section.modelSync.group.collapseAll")}
              </button>
            </div>
          )}

          {visibleModels().length > 0 && (
            <div class="model-sync-table-scroll">
            <table class="model-sync-table">
              <thead>
                <tr>
                  <th class="model-sync-select-col">
                    <input
                      type="checkbox"
                      class="model-sync-checkbox"
                      aria-label={t("settings.section.modelSync.bulk.selectAll")}
                      title={t("settings.section.modelSync.bulk.selectAll")}
                      checked={headerState() === "all"}
                      ref={(el: HTMLInputElement) => {
                        // `indeterminate` is a DOM property only (no attribute)
                        createEffect(() => {
                          el.indeterminate = headerState() === "some"
                        })
                      }}
                      disabled={isBusy()}
                      onChange={() => setSelection((current) => toggleRows(current, visibleModels()))}
                    />
                  </th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.provider")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.modelName")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.contextWindow")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.capabilities")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.status")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.type")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.lastTested")}</th>
                  <th style={{ color: "var(--text-muted)" }}>{t("settings.section.modelSync.actions")}</th>
                </tr>
              </thead>
              <tbody>
                <For each={visibleGroups()}>
                  {(group: ProviderGroup) => (
                    <>
                      <tr class="provider-group">
                        <td colSpan={9} class="provider-header">
                          <button
                            type="button"
                            class="model-sync-group-toggle"
                            aria-expanded={!isCollapsed(group.providerId)}
                            aria-label={t(
                              isCollapsed(group.providerId) ? "settings.section.modelSync.group.expand" : "settings.section.modelSync.group.collapse",
                              { provider: group.providerName },
                            )}
                            onClick={() => toggleGroup(group.providerId)}
                          >
                            <Show when={isCollapsed(group.providerId)} fallback={<ChevronDown class="w-4 h-4" />}>
                              <ChevronRight class="w-4 h-4" />
                            </Show>
                            <span class="model-sync-group-name">{group.providerName}</span>
                            <span class="model-sync-group-count">{modelCount(group.models.length)}</span>
                          </button>
                        </td>
                      </tr>
                      <Show when={!isCollapsed(group.providerId)}>
                        <For each={group.models}>
                          {(model: SyncedModelRow) => (
                            <tr class="model-row" classList={{ "is-selected": selection().has(rowKey(model.providerId, model.modelId)) }}>
                              <td class="model-sync-select-col">
                                <input
                                  type="checkbox"
                                  class="model-sync-checkbox"
                                  aria-label={t("settings.section.modelSync.bulk.selectRow", { name: model.modelName })}
                                  checked={selection().has(rowKey(model.providerId, model.modelId))}
                                  disabled={isBusy()}
                                  onChange={() => setSelection((current) => toggleKey(current, rowKey(model.providerId, model.modelId)))}
                                />
                              </td>
                              <td style={{ color: "var(--text-primary)" }}>{model.providerName}</td>
                              <td style={{ color: "var(--text-secondary)" }}>{model.modelName}</td>
                              <td style={{ color: "var(--text-secondary)" }}>{model.contextWindow}</td>
                              <td>{capabilityIcons(model.capabilities)}</td>
                              <td>
                                <button
                                  type="button"
                                  class="model-sync-status-cell"
                                  title={t("settings.section.modelSync.details.tooltip")}
                                  aria-label={t("settings.section.modelSync.details.tooltip")}
                                  onClick={() => setDetailsRow(model)}
                                >
                                  <StatusIcon status={model.status} errorDetails={model.errorDetails} />
                                </button>
                              </td>
                              <td>
                                <ModelIcon providerName={model.providerName} type={model.type} t={t} />
                              </td>
                              <td style={{ color: "var(--text-muted)" }}>
                                {model.lastTested !== null && model.lastTested > 0 ? new Date(model.lastTested).toLocaleString() : t("settings.section.modelSync.lastTested.never")}
                              </td>
                              <td>
                                {testModelButton(model)}
                              </td>
                            </tr>
                          )}
                        </For>
                      </Show>
                    </>
                  )}
                </For>
              </tbody>
            </table>
            </div>
          )}

          <Show when={emptyProviders().length > 0}>
            <div class="model-sync-empty-providers" role="note">
              <h5 class="model-sync-details-heading">{t("settings.section.modelSync.emptyProviders.title")}</h5>
              <ul class="model-sync-details-list">
                <For each={emptyProviders()}>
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

          {models().length > 0 && visibleModels().length === 0 && (
            <div class="settings-sync-status">
              <span class="text-muted-foreground">{t("settings.section.modelSync.noResults")}</span>
              <button
                class="selector-button selector-button-tertiary text-xs"
                onClick={handleClearFilters}
              >
                {t("settings.section.modelSync.clearAllFilters")}
              </button>
            </div>
          )}

          {status() !== "syncComplete" && models().length === 0 && (
            <p class="text-muted-foreground text-sm">{t("settings.section.modelSync.waitingForSync")}</p>
          )}
        </div>
      </div>

      {/* Test details dialog — opened by clicking a row's status badge */}
      {(() => {
        const details = activeDetails()
        if (!details) return null
        return (
        <div
          class="model-sync-details-overlay"
          role="presentation"
          onClick={() => setDetailsRow(null)}
        >
          <div
            class="model-sync-details-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t("settings.section.modelSync.details.title")}
            onClick={(e: MouseEvent) => e.stopPropagation()}
          >
            <div class="model-sync-details-header">
              <h4>{t("settings.section.modelSync.details.title")}</h4>
              <button
                type="button"
                class="selector-button selector-button-tertiary text-xs"
                onClick={() => setDetailsRow(null)}
                aria-label={t("settings.section.modelSync.details.close")}
              >
                ✕
              </button>
            </div>

            <div class="model-sync-details-body">
              <dl class="model-sync-details-grid">
                <dt>{t("settings.section.modelSync.provider")}</dt>
                <dd>{details.providerName} <span class="text-muted-foreground">({details.providerId})</span></dd>
                <dt>{t("settings.section.modelSync.modelName")}</dt>
                <dd>{details.modelName}</dd>
                <dt>{t("settings.section.modelSync.modelId")}</dt>
                <dd><code>{details.modelId}</code></dd>
                <dt>{t("settings.section.modelSync.status")}</dt>
                <dd><StatusIcon status={details.status} errorDetails={details.errorDetails} /> <span class="text-muted-foreground">({statusLabel(statusKind(details))})</span></dd>
                <dt>{t("settings.section.modelSync.lastTested")}</dt>
                <dd>
                  {details.lastTested !== null && details.lastTested > 0
                    ? new Date(details.lastTested).toLocaleString()
                    : t("settings.section.modelSync.lastTested.never")}
                </dd>
              </dl>

              <h5 class="model-sync-details-heading">{t("settings.section.modelSync.details.testRequest")}</h5>
              <pre class="model-sync-details-pre">{testRequestJson(details)}</pre>

              {details.errorDetails ? (
                <>
                  <h5 class="model-sync-details-heading">{t("settings.section.modelSync.details.result")}</h5>
                  <pre class="model-sync-details-pre model-sync-details-error">{details.errorDetails}</pre>

                  <h5 class="model-sync-details-heading">{t("settings.section.modelSync.details.recommendations")}</h5>
                  <ul class="model-sync-details-list">
                    <For each={recommendationsFor(details)}>
                      {(rec) => (
                        <li>
                          {renderRecommendation(rec, t)}
                        </li>
                      )}
                    </For>
                  </ul>
                </>
              ) : (
                details.status === "available" ? (
                  <>
                    <h5 class="model-sync-details-heading">{t("settings.section.modelSync.details.result")}</h5>
                    <p class="text-sm" style={{ color: "var(--text-secondary)" }}>
                      {t("settings.section.modelSync.details.resultAvailable")}
                    </p>
                  </>
                ) : (
                  <p class="text-sm text-muted-foreground">{t("settings.section.modelSync.details.noResult")}</p>
                )
              )}
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}