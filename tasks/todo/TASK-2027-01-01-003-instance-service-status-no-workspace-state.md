---
id: TASK-2027-01-01-003
title: CodeNomad UI — replace infinite "Loading LSP servers…" with explicit no-workspace state
complexity: tiny
track: implementation
slice: ui
specialists: [developer]
scr_id: null
created: 2027-01-01
enforce: [frontend-state]
parent: TASK-2027-01-01-001
---

# TASK-2027-01-01-003 — CodeNomad UI: explicit no-workspace state in InstanceServiceStatus

## Description

When CodeNomad's server has **no workspace** (e.g. pre-warm disabled, or all workspaces failed), the Status panel's LSP section hangs forever on:

> *Loading LSP servers…*

This made a dead server look like a slow one during the TASK-2027-01-01-001 investigation. The component has no terminal state for "the engine client was never created."

**Root cause (confirmed by source inspection):** `packages/ui/src/components/instance-service-status.tsx:47`:

```ts
const isLspLoading = () => isLoading() || !hasLspMetadata()
```

`hasLspMetadata()` is false whenever `metadata().lspStatus === undefined`. When there is no instance client, `loadInstanceMetadata()` never populates `lspStatus`, so `isLspLoading()` stays true **indefinitely** — there is no timeout, no error branch, no "no workspace" message. Same pattern applies to MCP (`isMcpLoading`, line 48) and plugins (`isPluginsLoading`, line 49), though those at least have an empty-state fallback string; LSP's fallback is the perpetual "Loading…".

## Fix

Distinguish three states in the LSP/MCP/plugins sections:

1. **Loading** — metadata fetch in flight (existing `isLoading()`)
2. **Populated** — metadata present (existing)
3. **No workspace / no client** — the instance has no `client` (or metadata fetch completed with no client), so the sections must render an explicit message like *"No workspace — start one to see LSP servers"* instead of "Loading…".

The cleanest lever: `loadInstanceMetadata()` in `packages/ui/src/lib/hooks/use-instance-metadata.ts` already logs `"Skipping fetch; client missing"` when `!client` — it should **record that fact** (e.g. set `lspStatus = []` / a sentinel) so the component can tell "never fetched" from "cannot fetch, no workspace". Then `instance-service-status.tsx` renders the no-workspace copy.

Add the new i18n strings to **all 10 locale files** under `packages/ui/src/lib/i18n/messages/<locale>/settings.ts` (en + 9 others), per the AGENTS.md i18n rule — never hardcode user-visible strings.

## Pre-Implementation Instructions

> `skill("enforce-frontend-state")`
> Complete the Pre-Flight Checklist before writing any code. This is a SolidJS component (not React/Zustand), but the SSOT + no-raw-fetch rules still apply: do not introduce component-local API state; read from the existing instance metadata store.

## Acceptance Criteria

- **AC-1**: With no workspace/client, the Status panel LSP section shows an explicit "no workspace" message — **not** "Loading LSP servers…".
- **AC-2**: With a healthy workspace, behavior is unchanged (LSP servers list or the existing empty state).
- **AC-3**: The new strings exist in all 10 locale message files; `bun run build` (or the repo's i18n duplicate-key check) passes.
- **AC-4**: A unit test covers the three-state rendering decision (loading / populated / no-workspace).
- **AC-5**: `bun run test` in the CodeNomad repo passes with no new failures attributable to this change.

## Dependencies

- None. Independent of TASK-2027-01-01-002 (different files).
- Do NOT touch `packages/server/src/auth/*`, `packages/ui/src/components/starguard-back-link.tsx`, or `packages/ui/src/lib/reconnection-manager.ts` — uncommitted parallel work.

## References

- `packages/ui/src/components/instance-service-status.tsx:39-49, 96-97`
- `packages/ui/src/lib/hooks/use-instance-metadata.ts:15-25` (the client-missing early return)
- i18n rule: `CodeNomad/AGENTS.md` § Multi-Language Support
- Parent task: `tasks/todo/TASK-2027-01-01-001-codenomad-workspace-initialization-fix.md` (AC-5)

---

# Post Implementation Updates

## developer: Post Implementation Expectations

- **Root cause fixed.** `loadInstanceMetadata()` (`packages/ui/src/lib/hooks/use-instance-metadata.ts`) now records `clientMissing: true` into the instance metadata when the engine client is absent (was a silent early-return that left `lspStatus` undefined forever). `hasMetadataLoaded()` treats `clientMissing` as terminal so the provider's `createEffect` stops re-triggering a fetch that will always early-return.
- **Three states distinguishable.** `InstanceMetadata` (`packages/ui/src/types/instance.ts`) gained an optional `clientMissing?: boolean`. A new pure module `packages/ui/src/components/instance-service-status-state.ts` exports `resolveServiceStatus({ isLoading, metadata })` → `"loading" | "populated" | "no-workspace"` and `serviceStatusMessageKey(section, state)` → the i18n key. `InstanceServiceStatus` (`instance-service-status.tsx`) now drives LSP/MCP/plugins sections off that decision; "no workspace" wins over "loading", so a dead engine renders explicit copy instead of a perpetual "Loading…".
- **i18n.** Added `instanceServiceStatus.{lsp,mcp,plugins}.noWorkspace` to all 10 locale `settings.ts` files (en, id, es, fr, ru, ja, zh-Hans, he, de, ne). No hardcoded user-visible strings.
- **Test (AC-4).** `packages/ui/src/components/instance-service-status-state.test.ts` (registered in `packages/ui/package.json` `test`) covers the three-state decision (loading / populated / no-workspace incl. "no-workspace wins over loading") plus key mapping and English-catalog presence.
- **Verification.** UI tests: 231/231 pass (was 222; +9 new). `tsc` typecheck clean. `vite build` (build:ui) succeeds. i18n duplicate-key check: PASS across 10 locales (30 noWorkspace keys, no `Duplicate i18n message key` thrown).
- **Not touched (parallel work):** `packages/server/src/auth/*`, `starguard-back-link.tsx`, `reconnection-manager.ts`, `.opencode/opencode.jsonc`, `sidecars/defaults.ts`. No commit/push (PMA owns commit authority).
- **Open note:** `packages/server` test suite reports 58 pre-existing failures (voice sessions, StarGuard auth bridge, model testing, tokidapp sockets, sidecar manager, understand-dashboard plugin-availability). None reference any symbol I changed and none are in the UI/instance/i18n domain; they are environment-dependent / tied to the uncommitted parallel work. Not attributable to this UI-only change.

## Reopen History

- (none yet)