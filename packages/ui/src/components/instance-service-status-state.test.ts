import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  resolveServiceStatus,
  serviceStatusMessageKey,
  type ServiceRenderState,
} from "./instance-service-status-state.ts"
import { settingsMessages as enSettings } from "../lib/i18n/messages/en/settings.ts"

// The loading / populated / no-workspace decision that drives the Status panel's
// LSP, MCP and plugins sections. Extracted as a pure function so the three-state
// rendering decision is unit-testable without rendering the Solid component
// (TASK-2027-01-01-003, AC-4).

describe("resolveServiceStatus — three-state decision", () => {
  it("reports 'loading' while a metadata fetch is in flight, with no client fact yet", () => {
    assert.equal(resolveServiceStatus({ isLoading: true, metadata: undefined }), "loading")
    assert.equal(resolveServiceStatus({ isLoading: true, metadata: {} }), "loading")
  })

  it("reports 'no-workspace' when the engine client is absent (AC-1 core)", () => {
    assert.equal(resolveServiceStatus({ isLoading: false, metadata: { clientMissing: true } }), "no-workspace")
  })

  it("'no-workspace' wins over 'loading' — a dead client must not keep spinning", () => {
    // The bug being fixed: isLspLoading() stayed true forever because there was
    // no client to fetch from. No-workspace must be terminal, not loading.
    assert.equal(
      resolveServiceStatus({ isLoading: true, metadata: { clientMissing: true } }),
      "no-workspace",
    )
  })

  it("reports 'populated' when loading finished and no client-missing fact was recorded", () => {
    // Healthy engine with zero LSP servers: populated, and the section's own
    // empty-message path handles the "no servers" copy.
    assert.equal(resolveServiceStatus({ isLoading: false, metadata: {} }), "populated")
    assert.equal(
      resolveServiceStatus({ isLoading: false, metadata: { lspStatus: [] } }),
      "populated",
    )
  })

  it("reports 'populated' with items present (AC-2 — healthy behavior unchanged)", () => {
    assert.equal(
      resolveServiceStatus({ isLoading: false, metadata: { lspStatus: [{ id: "ts", name: "TypeScript" } as never] } }),
      "populated",
    )
  })

  it("never returns 'loading' once clientMissing is recorded, regardless of isLoading", () => {
    assert.notEqual(
      resolveServiceStatus({ isLoading: true, metadata: { clientMissing: true } }),
      "loading",
    )
    assert.notEqual(
      resolveServiceStatus({ isLoading: false, metadata: { clientMissing: true } }),
      "loading",
    )
  })
})

describe("serviceStatusMessageKey — maps a render state to its i18n key", () => {
  const states: ServiceRenderState[] = ["loading", "populated", "no-workspace"]
  const sections = ["lsp", "mcp", "plugins"] as const

  it("maps loading → .loading, populated → .empty, no-workspace → .noWorkspace for every section", () => {
    for (const section of sections) {
      assert.equal(serviceStatusMessageKey(section, "loading"), `instanceServiceStatus.${section}.loading`)
      assert.equal(serviceStatusMessageKey(section, "populated"), `instanceServiceStatus.${section}.empty`)
      assert.equal(serviceStatusMessageKey(section, "no-workspace"), `instanceServiceStatus.${section}.noWorkspace`)
    }
  })

  it("every resolved key exists in the English message catalog (AC-3 coverage)", () => {
    for (const section of sections) {
      for (const state of states) {
        const key = serviceStatusMessageKey(section, state)
        assert.ok(
          key in enSettings,
          `English catalog is missing ${key}`,
        )
        assert.equal(
          typeof enSettings[key as keyof typeof enSettings],
          "string",
          `${key} must resolve to a string`,
        )
      }
    }
  })

  it("the no-workspace copy is distinct from the loading and empty copy", () => {
    for (const section of sections) {
      const noWorkspace = enSettings[serviceStatusMessageKey(section, "no-workspace") as keyof typeof enSettings]
      const loading = enSettings[serviceStatusMessageKey(section, "loading") as keyof typeof enSettings]
      const empty = enSettings[serviceStatusMessageKey(section, "populated") as keyof typeof enSettings]
      assert.notEqual(noWorkspace, loading, `${section}: no-workspace must differ from loading`)
      assert.notEqual(noWorkspace, empty, `${section}: no-workspace must differ from empty`)
    }
  })
})
