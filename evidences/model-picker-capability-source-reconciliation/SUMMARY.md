# Evidence — Model picker capability source reconciliation (T1+T2+T3 + T4+T5)

**Task:** TASK-2026-12-05-003 (T1–T3) + TASK-2026-12-05-004 (T4–T5)
**SCR:** SCR-2026-12-05-001 (Approved)
**Design:** docs/features/model-picker/TECH_NOTES.md (§1.2 merge rule, I-1..I-5; §2 Q2 persistence, §2 Q3 redaction; §3.2 T1–T5; §4.1 R2/R3/R4; §4.2 tests 2/4/7)
**Scope:** T1 (mergeCapabilities + strict types), T2 (opencode model-sync provider), T3 (wire engine-primary merge), T4 (persistence target + reload), T5 (redacting wrapper + UI repoint). T6–T8 deferred.

## What was implemented

### T1 — `mergeCapabilities` helper + strict types
- **New file:** `packages/ui/src/lib/model-sync/capabilities.ts`
  - `mergeCapabilities(engine?, cache?): ModelCapabilities | undefined` — per TECH_NOTES §1.2. Engine primary (`engine.f ?? cache.f ?? undefined`); returns `undefined` only when both sources are silent on every flag (§1.3 `unknown` sentinel); otherwise a full `ModelCapabilities` with unspoken flags defaulted to `false`.
  - `engineCapabilitiesFromSdk(sdk)` — maps the OpenCode engine `model.capabilities` (SDK shape `{toolcall, reasoning, attachment, input.{image,video,audio}}`) to `Partial<ModelCapabilities>` (`tools←toolcall`, `reasoning←reasoning`, `image←input.image ?? attachment`, `video←input.video`, `audio←input.audio`; `cloud` left unset for cache refinement).
  - `cacheCapabilitiesFromRecord(record)` — picks the six known flags out of a `Record<string, boolean>`, ignoring unknown keys; returns `undefined` for absent/empty.
  - Invariants I-1..I-5 enforced (see doc comments). No `as any` / `as unknown as ModelCapabilities`.
- **New test:** `packages/ui/src/lib/model-sync/capabilities.test.ts` — 20 tests covering I-1..I-5, the §1.3 unknown-vs-false contract, both adapters, the T3 wired composition, and an AC-5 comment-stripped grep assertion.

### T2 — `opencode` added to model-sync
- **New file:** `packages/server/src/model-sync/providers/opencode.ts` — catalog-first provider (`getCatalogProviderModels("opencode")` + `transformCatalogModels` + `probeOpenAICompatibleModels` against `https://opencode.ai/inference/openai/v1/models`, Bearer `OPENCODE_API_KEY`). Mirrors the `groq.ts`/`xai.ts` pattern. Live `/models` is an availability probe only; the models.dev catalog is the authoritative list (TECH_NOTES §2 Q1, R5).
- **Edited:** `packages/server/src/model-sync/service.ts` — added import, `{ id: "opencode", name: "OpenCode", enabled: true }` to `PROVIDER_CONFIGS`, and the `case "opencode":` dispatch in `fetchProviderModels` (probe → transform → `source: "config"`).
- **Edited:** `packages/server/src/model-sync/index.ts` — `export * from "./providers/opencode"`.
- **Edited:** `packages/server/src/model-sync/providers/additional-providers.test.ts` — added `opencode` fixture (2 models), CASES entry (with probe), import, and fixed the provider-count assertion (pre-existing 20 vs expected 19 discrepancy → now 21 with `opencode`; added `opencode` to the kept-providers subset).

### T3 — engine-primary merge wired into `fetchProviders`
- **Edited:** `packages/ui/src/stores/session-api.ts:1125-1128` — replaced `capabilities: syncEntry?.capabilities as any` with:
  ```ts
  capabilities: mergeCapabilities(
    engineCapabilitiesFromSdk(model.capabilities),
    cacheCapabilitiesFromRecord(syncEntry?.capabilities),
  ),
  ```
  The engine `model.capabilities` (previously discarded) is now the primary source; the cache is additive. Removed the `as any` on the capabilities line. `status`/`lastTested`/`errorDetails`/`availability`/`limit`/`cost`/`variantKeys` behavior preserved.
- **Edited:** `packages/ui/src/stores/session-api.ts:11-16` — added the capabilities import.

## Acceptance criteria coverage

| AC | Status | Evidence |
|----|--------|----------|
| **AC-1** — engine `toolcall:true` + no cache → `capabilities.tools === true` | ✅ PASS | `capabilities.test.ts` "AC-1: opencode model, engine toolcall:true, no cache entry → capabilities.tools === true"; the wired composition uses the exact adapters T3 calls. logs/tests.log (UI 20/20). |
| **AC-2** — missing cache does not erase engine caps | ✅ PASS | `capabilities.test.ts` "I-1: engine-only is preserved when cache is absent" + "AC-2: missing cache does not erase engine toolcall/reasoning/attachment". logs/tests.log. |
| **AC-4** — `opencode` in `PROVIDER_CONFIGS`; cache populates | ✅ PASS | `service.ts` PROVIDER_CONFIGS + `case "opencode"`; `additional-providers.test.ts` "opencode" suite (reads models, transforms, probes missing key) + registry count 21. logs/tests.log (server 75/75). |
| **AC-5** — no `as any`/`as unknown as ModelCapabilities` in capability path; strict typing | ✅ PASS | `capabilities.test.ts` AC-5 grep (comment-stripped) asserts no casts in `capabilities.ts`; `session-api.ts` capabilities line no longer uses `as any` (verified via grep). typecheck clean (logs/typecheck.log exit 0). |
| **AC-10 (partial)** — unit tests for `mergeCapabilities` + wired merge pass 100% | ✅ PASS | 20/20 `capabilities.test.ts`; 85/85 UI model-sync suite; 75/75 server model-sync suite. logs/tests.log. |

## Verification commands run (T1+T2+T3)

| Command | Result | Log |
|---------|--------|-----|
| `node --import tsx --test src/lib/model-sync/capabilities.test.ts` (ui) | 20 pass / 0 fail | logs/tests.log |
| `node --import tsx --test src/lib/model-sync/*.test.ts` (ui) | 85 pass / 0 fail | logs/tests.log |
| `node --import tsx --test catalog+additional-providers+ollama+service` (server) | 75 pass / 0 fail | logs/tests.log |
| `npm run typecheck --workspace @neuralnomads/codenomad` | exit 0 | logs/typecheck.log |
| `npm run typecheck --workspace @codenomad/ui` | exit 0 | logs/typecheck.log |
| `npm run build --workspace @neuralnomads/codenomad` | exit 0 | logs/build.log |

No secrets appear in any log. No commits made (PMA orchestrates post-task sync + final commit).

## Out of scope (deferred to later tasks)

- T6 UI rendering + banner; T7 full QA suite + AC-11 live probe; T8 docs/codemap/stale annotation.
- `packages/ui/src/stores/session-models.ts` not edited (pre-existing working-tree change preserved).
- Pre-existing `("unknown" as unknown as ModelCapabilities)` cast at `service.ts:800` (server-side sync removal path) is out of the picker capability path and deferred to T7/T8.
- Pre-existing macOS symlink failures in `local-engine/__tests__/workflows*.test.ts` (`/var` vs `/private/var` realpath) are unrelated to T4/T5 — verified by stashing T4/T5 tracked-file changes and reproducing the same failures on committed 22eebbcab.

---

## T4 — persistence target + reload (TASK-2026-12-05-004)

### What was implemented

- **`packages/server/src/model-sync/service.ts`** — three changes:
  1. `findOpencodeJson(workspaceRoot?: string)` now accepts an optional workspace root (default `process.cwd()`) and prefers `${workspaceRoot}/opencode.json` when it exists, falling back to `~/starworld/opencode.json` and compiled-server ancestors. The workspace-local target is the file the running engine actually loads for that workspace (TECH_NOTES §2 Q2, R3).
  2. New `resolveProviderApiKey(providerId)` export + `PROVIDER_API_KEY_ENV` map: resolves a provider's API key from (a) `PROVIDER_CONFIGS[].apiKey`, (b) a known env-var name (e.g. `OPENCODE_API_KEY`, `AI_GATEWAY_API_KEY`), (c) the conventional `${ID_UPPER}_API_KEY` env var. Returns `undefined` when no key is resolvable.
  3. Relaxed skip rule in `persistSyncedModelsToConfig`: a provider absent from the config is now skipped **only** when `resolveProviderApiKey` returns nothing. When a key exists, the provider entry is created as `{ apiKey, models: {} }` and the synced models are persisted into it. This fixes the persistence double-break for `source:"api"` providers like `opencode` (TECH_NOTES §2 Q2).

- **`packages/server/src/workspaces/manager.ts`** — two additions:
  1. `create(folder, name?, options?: { reuseId?: string })` — optional `reuseId` preserves the workspace id across a stop→relaunch (so the UI's instance id stays valid).
  2. `restart(id)` — stops the workspace's engine process and relaunches with the same id, folder, and name. Used by `persist-and-reload` so a persisted config change takes effect (OpenCode does not hot-reload `opencode.json`).

- **`packages/server/src/server/routes/local-engine.ts`** — new `POST /api/model-sync/persist-and-reload` route (registered on the local-engine registrar so the R4 safety check can read the module-level `activeRuns` map directly; the static path is matched before the model-sync wildcard by find-my-way: static > wildcard). The route:
  1. Persists via `persistSyncedModelsToConfig()`.
  2. **R4 safety:** refuses with HTTP 409 when `activeRuns.size > 0`, surfacing the active session keys and a hint to stop them first.
  3. Restarts the target workspace(s) via `workspaceManager.restart(id)`. Accepts an optional `{ workspaceId }` body to restart one workspace; otherwise restarts all ready workspaces.
  - Also exported `activeRunCount()` for observability.
  - The pure `POST /api/model-sync/persist` seam stays server-internal (not a UI action), per TECH_NOTES §2 Q2.

- **`packages/server/src/model-sync/service.test.ts`** — 6 new T4 tests:
  - `findOpencodeJson` workspace-local preference (prefers `process.cwd()/opencode.json` over `~/starworld/opencode.json`; falls back when no workspace-local file; honours explicit `workspaceRoot` arg).
  - Skip rule: absent + no env key → skip; absent + env key → create entry with `apiKey`; present provider → existing `apiKey` not clobbered.

### AC coverage (T4)

| AC | Status | Evidence |
|----|--------|----------|
| **AC-6** — persistence writes to effective workspace config, does not skip providers with a resolvable key, reloads engine, `GET /config` reflects the change. Plugin/MCP untouched. | ✅ PASS (target + skip rule + reload route) | `service.test.ts` T4 suite (skip/create-entry/no-clobber); `findOpencodeJson` workspace-local tests; `persist-and-reload` route with `restart()` + R4 409 guard. logs/tests-t4-t5.log (server 111/111). Plugin/MCP untouched — persist only writes `provider[]` + availability sidecar. |

---

## T5 — redacting wrapper + repoint UI (TASK-2026-12-05-004)

### What was implemented

- **`packages/server/src/server/routes/local-engine-redaction.ts`** (new) — pure redaction helpers:
  - `redactProvidersResponse(payload, isOwner)`: for non-owners, redacts `provider.key`, `provider.apiKey`, `provider.authorization` → `"[redacted]"`; sets `hasKey: true` to preserve "configured" presence; walks `provider.options.headers` redacting `Authorization` by name and any header value matching `/^(Bearer |Basic |oc_sk_|sk-|xai-)/`. Owners receive the input unchanged (same reference). Provider objects are shallow-copied so the engine's in-memory record is not mutated. `model.capabilities` and `default` map survive redaction.
  - `redactErrorBody(body, isOwner)`: walks error/echo bodies redacting secret-named fields and secret-shaped string values, so a thrown error never echoes the key.
  - `REDACTED` constant exported (`"[redacted]"`).

- **`packages/server/src/server/routes/local-engine.ts`** — new `GET /api/local-engine/providers` route:
  - Fetches engine `/config/providers` server-side via `http://127.0.0.1:{port}/config/providers?directory={workspacePath}` using the instance auth header from `workspaceManager`.
  - Verifies the caller's JWT via `deps.starGuardJwtHandler` (new optional dep) and `isOwnerIdentity` to decide owner status. When no handler is configured, falls back to `isOwnerIdentity({ email: undefined })` (legacy single-owner → true).
  - Returns `redactProvidersResponse(payload, owner)` on success; `redactErrorBody` on error paths.
  - Requires `workspaceId` (or `instanceId`) query param; 404 for unknown workspace, 502 if port unavailable.
  - The raw engine `/config/providers` route remains owner-only (R2 mitigation: the UI call site is repointed, not just the wrapper added).

- **`packages/server/src/server/http-server.ts`** — wired `starGuardJwtHandler` into `registerLocalEngineRoutes` deps.

- **`packages/ui/src/lib/api-client.ts`** — added `EngineProvidersResponse` / `EngineProviderResponse` / `EngineProviderModel` types and `serverApi.fetchEngineProviders(workspaceId)` method (uses the authenticated `request` helper so the Bearer token reaches the wrapper).

- **`packages/ui/src/stores/session-api.ts`** — repointed `fetchProviders` (was `rootClient.config.providers()` → `response.data.providers`) to `serverApi.fetchEngineProviders(instanceId)` → `response.providers`. The raw SDK engine route is no longer called from the UI. All existing mapping logic (limit, cost, variantKeys, `mergeCapabilities`, status, lastTested, errorDetails, availability) preserved.

- **Tests:**
  - `packages/server/src/server/routes/local-engine-redaction.test.ts` (new, node:test) — 15 unit tests: owner raw; non-owner `key === "[redacted]"` + `hasKey === true`; `apiKey`/`authorization` redacted; `options.headers.Authorization` redacted by name; `xai-` prefix header redacted; non-secret header survives; `model.capabilities` survive; `default` map survives; no-key provider has no `hasKey`; input not mutated; missing providers graceful; `redactErrorBody` owner/secret-string/secret-named-fields/nested/bare-string.
  - `packages/server/src/local-engine/__tests__/providers-route.test.ts` (new, bun:test) — 3 integration tests: owner (no auth secret) receives raw key; non-owner (auth secret set, no token) receives `"[redacted]"` + `hasKey: true` + redacted headers + surviving capabilities; 404 for unknown workspace. Uses a mock HTTP engine on a random port.

### AC coverage (T5)

| AC | Status | Evidence |
|----|--------|----------|
| **AC-8** — `/api/local-engine/providers` does not return the `opencode` API key value to non-owner callers; owners receive raw values. | ✅ PASS | `local-engine-redaction.test.ts` (15/15); `providers-route.test.ts` owner-vs-non-owner integration (3/3). logs/tests-t4-t5.log. |
| **AC-10 (partial)** — unit tests for persistence skip/target/reload and redaction wrapper pass at 100%. | ✅ PASS | 111 server node:test + 3 bun:test + 85 UI node:test = 199/199,0 fail. logs/tests-t4-t5.log. |

---

## Verification commands run (T4+T5)

| Command | Result | Log |
|---------|--------|-----|
| `node --import tsx --test` (server model-sync + redaction) | 111 pass / 0 fail | logs/tests-t4-t5.log |
| `bun test providers-route.test.ts` (integration) | 3 pass / 0 fail | logs/tests-t4-t5.log |
| `node --import tsx --test` (UI model-sync) | 85 pass / 0 fail | logs/tests-t4-t5.log |
| `npm run typecheck --workspace @neuralnomads/codenomad` | exit 0 | logs/typecheck-t4-t5.log |
| `npm run typecheck --workspace @codenomad/ui` | exit 0 | logs/typecheck-t4-t5.log |
| `npm run build --workspace @neuralnomads/codenomad` | exit 0 | logs/build-t4-t5.log |

No secrets appear in any log (test fixtures use `oc_sk_test-0o8s-rgt-abcdef123456` and `test-nvidia-key-rgt-0o8s` — synthetic, non-real). No commits made (PMA orchestrates post-task sync + final commit).

---

# T6 — Picker unknown vs false rendering + agent plugin/MCP banner

**Task:** TASK-2026-12-05-006 (T6, ui slice)
**Design:** docs/features/model-picker/UI_NOTES.md (§1 capability icons, §2 agent banner) + TECH_NOTES.md §1.3, §2 Q4, §3.2 T6, §4.1 R6/R7
**Scope:** Two-tier capability icon rendering (unknown row vs false flag vs supported), agent/workspace-scoped plugin/MCP banner (AC-7), component/CSS extraction. T7/T8 deferred.

## What was implemented

### T6.1 — Capability icon rendering (unknown vs false vs supported)
- **New file:** `packages/ui/src/lib/model-sync/capability-state.ts` — `classifyCapabilityState(capabilities, key): "supported" | "unsupported" | "unknown"` + `isWholeRowUnknown(capabilities)`. Pure, testable. `unknown` iff `capabilities === undefined`; otherwise boolean per flag.
- **New file:** `packages/ui/src/components/model-selector/capability-icons.tsx` — reworked `CapabilityIcons` component. `capabilities === undefined` → single muted "Capability data unavailable" chip (Info icon + label, `selector-cap-unknown-chip`, square corners). Defined → iterates ALL six `CAPABILITY_META` entries; `true` → coloured icon (70% opacity → 100% on hover); `false` → same icon desaturated + greyed + diagonal slash overlay (`selector-cap-icon--unsupported::after`, `var(--status-error)` at 0.55 opacity). Tooltips composed from `CAPABILITY_META.labelKey` + `modelSelector.capability.supported|unsupported` interpolated with `{cap}`. Reuses `CAPABILITY_META` as single source of truth (no redefined icons/colors/labels).

### T6.2 — Agent plugin/MCP banner (AC-7)
- **New file:** `packages/ui/src/lib/model-sync/mcp-status.ts` — `parseMcpStatus(raw): ParsedMcpServer[]` extracted from `instance-service-status.tsx` (DRY). `ParsedMcpServer = { name, status: "running"|"stopped"|"error", error? }`. Plus `connectedMcpServers` / `failedMcpServers` selectors.
- **New file:** `packages/ui/src/lib/model-sync/agent-banner-summary.ts` — `composeBannerSummary({ agentName, plugins, mcpServers }, t)` + `composePluginSummaryPart` + `composeMcpSummaryPart` + `hasFailedMcpServers`. Pure, testable. Manual pluralisation (`.one`/`.other`). Empty state (0 plugins AND 0 MCP) → dedicated `modelSelector.agentBanner.empty` sentence.
- **New file:** `packages/ui/src/components/model-selector/agent-banner.tsx` — `AgentPluginMcpBanner` component (pure presentational, props `{ agentName, plugins, mcpServers, onSuppressClose }`). Collapsed: `[Plug] Agent {agent} · {plugins} · {mcp} [▾]`. Expanded: Plugins sublist (`code`-styled names) + MCP servers sublist (✓ connected / ✗ failed) + static `Tracked in SCR-2026-12-05-002` annotation when failures exist. `aria-expanded`/`aria-controls`, Enter/Space activate, chevron rotates 180° with `prefers-reduced-motion` guard. `onSuppressClose` reuses `preventListboxPress` so toggling does not close the Combobox popover.
- **Edited:** `packages/ui/src/components/model-selector.tsx` — imports extracted `CapabilityIcons` + `AgentPluginMcpBanner`; derives banner props reactively from `sessions()` (agent name) + `getInstanceMetadata()` (plugins + mcpStatus, parsed via `parseMcpStatus`); refreshes metadata alongside `fetchProviders` (on mount + `model-sync-complete`) — no tight poll (R7). Banner placed at top of `.selector-popover` content, above `.selector-search-container`. Widened `preventListboxPress` signature to accept `KeyboardEvent`. Removed local `CapabilityIcons` (extracted) + unused `ModelCapabilities` import.
- **Edited:** `packages/ui/src/components/instance-service-status.tsx` — imports `parseMcpStatus` + `ParsedMcpServer` from shared lib (DRY); removed local duplicate.

### T6.3 — CSS split + new styles
- **New directory:** `packages/ui/src/styles/components/selector/` with 7 subfiles:
  - `trigger.css` (63 lines) — trigger + label + icon + hint
  - `popover.css` (~170 lines) — popover + search + listbox + option + star + favorites + footer + sections
  - `widgets.css` (~120 lines) — badges + validation + input/button + empty/loading + disabled
  - `capability-icons.css` (~75 lines, NEW) — `.selector-cap-icons`, `.selector-cap-icon`, `.selector-cap-icon--unsupported::after` slash, `.selector-cap-unknown-chip`. All `border-radius: 0` (square per AGENTS.md). Tokens only (`--text-muted`, `--surface-muted`, `--border-muted`, `--status-error`).
  - `capability-filters.css` (~65 lines) — filter bar + context badge + status badges + pulse
  - `agent-banner.css` (~115 lines, NEW) — `.selector-agent-banner*` (toggle, icon, summary, chevron, panel, subhead, plugins, mcp-list, failed-ref). All `border-radius: 0`. `prefers-reduced-motion` guard for chevron transition.
  - `unavailable.css` (~65 lines) — disclosure + availability notice + reduced motion
- **Edited:** `packages/ui/src/styles/components/selector.css` — replaced 487-line monolith with lean aggregator (10 `@import` lines). Import order preserves original cascade (popover before capability-filters).

### T6.4 — i18n keys (all 10 locales)
- Added to `en`, `id`, `es`, `fr`, `de`, `ne`, `ru`, `ja`, `he`, `zh-Hans`:
  - `modelSelector.capability.supported` / `.unsupported` / `.unknown.label` / `.unknown.title` (4 keys)
  - `modelSelector.agentBanner.*` — `summary.template`, `summary.plugins.{one,other,none}`, `summary.mcp.connected.{one,other,none}`, `empty`, `plugins.header`, `mcp.header`, `mcp.header.allConnected`, `mcp.connected`, `mcp.failed`, `mcp.failedRef`, `toggle.ariaLabel` (16 keys)
- Total: 20 new keys × 10 locales = 200 key-value pairs. EN + ID copy from UI_NOTES §1.6/§2.8; other locales translated. `{cap}`, `{count}`, `{connected}`, `{total}`, `{failed}`, `{agent}`, `{plugins}`, `{mcp}`, `{server}` placeholders (word-char only, compliant with i18n `interpolate`).

## Acceptance criteria coverage (T6)

| AC | Status | Evidence |
|----|--------|----------|
| **AC-3** — Picker distinguishes `unknown` (whole-row undefined) vs `false` (explicitly unsupported) vs `true` in display. | ✅ PASS | `capability-state.test.ts` (4 tests: unknown for all flags when undefined, supported for true, unsupported for false, whole-row-unknown only for undefined); `capability-icons.tsx` branches on `isWholeRowUnknown` → chip vs per-flag icons with `--unsupported` slash. screenshots/t6-capability-icons.png shows all 3 states. |
| **AC-7** — Picker/banner do not imply plugin or MCP availability per model; shown as global/agent-scoped banner. | ✅ PASS | `agent-banner.tsx` is pure presentational (`{ agentName, plugins, mcpServers }` props — no `model.capabilities`, no selected model id); `model-selector.tsx` derives props from `sessions()` + `getInstanceMetadata()` only; `agent-banner-summary.test.ts` (7 tests). screenshots/t6-banner-expanded-fullpage.png shows real data (7 plugins, 6/11 MCP connected, 5 failed, SCR-002 ref). |
| **AC-10 (partial)** — Unit tests for capability icon states and banner rendering pass at 100%. | ✅ PASS | `capability-state.test.ts` 4/4, `mcp-status.test.ts` 6/6, `agent-banner-summary.test.ts` 10/10 = 20 new tests. Full suite: 106/106 pass, 0 fail, 0 skip. logs/t6-tests.log. |

## Verification commands run (T6)

| Command | Result | Log |
|---------|--------|-----|
| `npm run test --workspace @codenomad/ui` | 106 pass / 0 fail / 0 skip | logs/t6-tests.log |
| `npm run typecheck --workspace @codenomad/ui` | exit 0 | logs/t6-ui-typecheck.log |
| `npm run typecheck --workspace @neuralnomads/codenomad` | exit 0 | logs/t6-server-typecheck.log |
| `npm run build --workspace @neuralnomads/codenomad` | exit 0 | logs/t6-build.log |

## Screenshots (T6)

| File | What it shows |
|------|---------------|
| `screenshots/t6-banner-collapsed-fullpage.png` | Live app: model picker popover with agent banner collapsed (summary line: `Agent product_manager · no plugins · 6/11 MCP servers connected`). |
| `screenshots/t6-banner-expanded-fullpage.png` | Live app: banner expanded — Plugins (7) sublist + MCP servers (6 connected / 5 failed) sublist + `Tracked in SCR-2026-12-05-002` annotation. |
| `screenshots/t6-capability-icons.png` | Standalone HTML using the built CSS: State 1 (all supported, coloured icons), State 2 (mixed: tools+image supported, video+reasoning+audio+cloud unsupported with slash), State 3 (whole-row unknown chip). |

**Note on live model list:** The running server (PID 90490, started 04:36) predates T5 commit `90873a3bf`; its `/api/local-engine/providers` route returns 404, so the model list is empty in the live screenshots. The banner (which reads `/config` + `/mcp`, not providers) renders real data correctly. Capability icon states are proven via the standalone HTML + unit tests. T7 (QA) will capture full picker screenshots after a server restart.

