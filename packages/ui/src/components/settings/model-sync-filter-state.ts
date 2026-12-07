import { createMemo, createSignal, type Accessor } from "solid-js"

import type { ErrorType } from "../../lib/model-sync/error-type"
import {
  providerGroups,
  type CapabilityKey,
  type ModelSyncFilter,
  type ProviderGroup,
  type SyncedModelRow,
} from "../../lib/model-sync/filter-models"

const toggleIn = <T,>(current: T[], value: T): T[] =>
  current.includes(value) ? current.filter((v) => v !== value) : [...current, value]

/**
 * Filter state for the Model Status table: search, filter kind, provider,
 * capability / status / error-type chips, and the grouped rows they produce.
 */
export function createModelSyncFilters(models: Accessor<SyncedModelRow[]>) {
  const [searchQuery, setSearchQuery] = createSignal<string>("")
  const [selectedFilter, setSelectedFilter] = createSignal<ModelSyncFilter>("all")
  const [selectedProvider, setSelectedProvider] = createSignal<string | null>(null)
  const [selectedCapabilities, setSelectedCapabilities] = createSignal<CapabilityKey[]>([])
  // Status / error-type facet chips (multi-select; OR within a facet, AND across filters).
  const [selectedStatuses, setSelectedStatuses] = createSignal<string[]>([])
  const [selectedErrorTypes, setSelectedErrorTypes] = createSignal<ErrorType[]>([])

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

  const clearFilters = () => {
    setSearchQuery("")
    setSelectedFilter("all")
    setSelectedProvider(null)
    setSelectedCapabilities([])
    setSelectedStatuses([])
    setSelectedErrorTypes([])
  }

  // Called whenever fresh rows arrive: a provider filter whose provider is gone
  // from the data is cleared explicitly (REOPEN-AC-1).
  const ensureProviderSelection = (rows: SyncedModelRow[]) => {
    const selected = selectedProvider()
    if (!selected) return
    if (!rows.some((r) => r.providerId === selected)) setSelectedProvider(null)
  }

  return {
    searchQuery,
    setSearchQuery,
    selectedFilter,
    setSelectedFilter,
    selectedProvider,
    setSelectedProvider,
    selectedCapabilities,
    selectedStatuses,
    selectedErrorTypes,
    toggleCapability: (capability: CapabilityKey) => setSelectedCapabilities((current) => toggleIn(current, capability)),
    toggleStatus: (status: string) => setSelectedStatuses((current) => toggleIn(current, status)),
    toggleErrorType: (type: ErrorType) => setSelectedErrorTypes((current) => toggleIn(current, type)),
    providerOptions,
    visibleGroups,
    visibleModels,
    clearFilters,
    ensureProviderSelection,
  }
}

export type ModelSyncFilters = ReturnType<typeof createModelSyncFilters>
