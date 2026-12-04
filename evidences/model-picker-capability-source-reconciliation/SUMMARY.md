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
