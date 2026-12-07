import { createMemo, createSignal, type Accessor } from "solid-js"

import type { ProviderGroup } from "../../lib/model-sync/filter-models"
import { allGroupsCollapsed, collapseGroups, expandGroups, toggleCollapsed } from "../../lib/model-sync/provider-groups"

export interface GroupCollapse {
  isCollapsed: (providerId: string) => boolean
  toggle: (providerId: string) => void
  allCollapsed: Accessor<boolean>
  toggleAll: () => void
}

/**
 * Which provider groups the user has collapsed. Absent = expanded, so a
 * provider that appears after a re-sync starts open. Independent of the model
 * rows, so the 5s poll refresh never resets it.
 */
export function createGroupCollapse(groups: Accessor<ProviderGroup[]>): GroupCollapse {
  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set())
  return {
    isCollapsed: (providerId) => collapsed().has(providerId),
    toggle: (providerId) => setCollapsed((current) => toggleCollapsed(current, providerId)),
    allCollapsed: createMemo(() => allGroupsCollapsed(collapsed(), groups())),
    toggleAll: () =>
      setCollapsed((current) =>
        allGroupsCollapsed(current, groups()) ? expandGroups(current, groups()) : collapseGroups(current, groups()),
      ),
  }
}
