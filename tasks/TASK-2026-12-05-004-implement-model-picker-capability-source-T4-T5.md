---
id: TASK-2026-12-05-004
title: Implement model picker capability source reconciliation — T4+T5 (persistence target + reload, redaction wrapper)
complexity: standard
track: implementation
slice: logic
status: done
commit: 90873a3bf
assignee: developer
scr: SCR-2026-12-05-001
design: docs/features/model-picker/TECH_NOTES.md
origin: TASK-2026-12-05-003 (T1-T3 committed as 22eebbcab)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-001-model-picker-capability-source-reconciliation.md`
2. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/TECH_NOTES.md` — §2 Q2 (persistence), §2 Q3 (redaction), §3.2 T4/T5, §4.1 R2/R3/R4, §4.2 tests 2/4/7.
3. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-003-implement-model-picker-capability-source-T1-T2-T3.md` (T1-T3 landed).
4. Current source (verify lines):
   - `packages/server/src/model-sync/service.ts:239-252` (`findOpencodeJson`), `:344-459` (`persistSyncedModelsToConfig`, skip rule `:384-388`, no reload).
   - `packages/server/src/server/routes/model-sync.ts` and `model-sync/routes.ts:160-168` (persist handler).
   - `packages/server/src/server/routes/local-engine.ts` (add wrapped route).
   - `packages/server/src/auth/owner-allowlist.ts:24-30` (`isOwnerIdentity`).
   - `packages/ui/src/stores/session-api.ts:1081` (`rootClient.config.providers()` call site to repoint).
   - `packages/server/src/workspaces/manager.ts` (workspace restart path for reload).

# Scope

Implement slices T4 and T5 from the design note.

## T4 — persistence target + reload
- `findOpencodeJson()` must prefer a workspace-local `opencode.json` when it exists (workspace root), else fall back to the injected config layer / `~/starworld/opencode.json`. Add a test asserting workspace-local preference (R3).
- Relax the skip rule in `persistSyncedModelsToConfig` (`service.ts:384-388`): skip a provider only when it is absent **and** has no resolvable `apiKey` from env/config. When a key exists, create/extend the provider entry with that key and the synced models (per TECH_NOTES §2 Q2).
- Add `POST /api/model-sync/persist-and-reload` that persists then triggers an engine config reload via the workspace manager restart path. Persist-without-reload must not be exposed as a UI action (keep pure persist as a server-internal test seam).
- Reload safety (R4): `persist-and-reload` must refuse (or queue) when active sessions exist for the workspace; surface the constraint.
- Unit tests: provider absent + no key → skip; provider absent + env key → create entry; workspace-local target preference; parser-gate rejection still writes availability sidecar (regression guard).

## T5 — redacting wrapper + repoint UI
- Add `GET /api/local-engine/providers` that fetches engine `/config/providers` server-side and redacts secret fields for non-owner callers using `isOwnerIdentity`. Redact: `provider.key`, `provider.apiKey`, `provider.authorization`, `provider.options.headers.Authorization`, and any header value matching `/^(Bearer |Basic |oc_sk_|sk-|xai-)/` → `"[redacted]"`; preserve `hasKey: true` so UI can show "configured". Owners get raw values.
- Repoint the UI `fetchProviders` path (`session-api.ts:1081`) to call the wrapper instead of the raw SDK engine route. The raw engine route remains owner-only.
- Unit tests: owner caller → key present; non-owner → `key === "[redacted]"`, `hasKey === true`; secret headers redacted; error/echo paths redacted.
- Integration test: `GET /api/local-engine/providers` owner vs non-owner response shape.

# Out of scope (later tasks)

- T6 UI rendering + banner, T7 full QA + AC-11 live probe, T8 docs/codemap/stale annotation. Do NOT implement those here. Do NOT edit `packages/ui/src/stores/session-models.ts` (pre-existing change already committed). Do NOT implement SCR-002 MCP fixes.

# Acceptance criteria (traceable to SCR)

- **AC-6** — `persistSyncedModelsToConfig` writes to the effective workspace config for the target provider, does not skip providers with a resolvable key, reloads the engine, and `GET /config` reflects the change. Plugin/MCP untouched. (T4 + test)
- **AC-8** — `/api/local-engine/providers` does not return the `opencode` API key value to non-owner callers; owners receive raw values. (T5 + test)
- **AC-10 (partial)** — Unit tests for persistence skip/target/reload and redaction wrapper pass at 100%.

# Constraints

- 100% automated test pass rate. No failing/skipped tests.
- Use `edit` for existing files; `write` for new files only.
- Do not commit. PMA will orchestrate post-task sync (tech_lead review) + final commit.
- Redact secrets in evidence; no API key values in logs.
- Run `npm run typecheck --workspace @neuralnomads/codenomad` + `@codenomad/ui`; `npm run build --workspace @neuralnomads/codenomad`.
- Do not stage `packages/ui/src/stores/session-models.ts` or `docs/scrs/SCR-2026-12-05-002-*`.

# Evidence packet

Produce under `evidences/model-picker-capability-source-reconciliation/` (append):
- `SUMMARY.md` — update with T4+T5 implementation + AC-6/AC-8/AC-10 mapping.
- `logs/` — typecheck, build, test output.

# Definition of done

- T4+T5 implemented; typecheck + build + tests pass 100%; evidence updated; no commit yet; report handed to PMA.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- **T4 — persistence target + reload:**
  - `findOpencodeJson(workspaceRoot?)` in `packages/server/src/model-sync/service.ts` now accepts an optional workspace root (default `process.cwd()`), prefers `${workspaceRoot}/opencode.json` when it exists, falls back to `~/starworld/opencode.json` + compiled-server ancestors. 3 tests in `service.test.ts` cover workspace-local preference, fallback, and explicit-arg.
  - New `resolveProviderApiKey(providerId)` export + `PROVIDER_API_KEY_ENV` map in `service.ts`: resolves keys from config → known env var → `${ID_UPPER}_API_KEY` convention. Returns `undefined` when unresolvable.
  - Relaxed skip rule in `persistSyncedModelsToConfig` (`service.ts` ~line 388): absent provider is skipped only when `resolveProviderApiKey` returns nothing; when a key exists, creates `{ apiKey, models: {} }` and persists synced models. 3 tests cover skip/create-entry/no-clobber.
  - `WorkspaceManager.create()` in `packages/server/src/workspaces/manager.ts` accepts optional `{ reuseId }` (preserves workspace id across relaunch). New `WorkspaceManager.restart(id)` stops + relaunches with the same id/folder/name.
  - New `POST /api/model-sync/persist-and-reload` route in `packages/server/src/server/routes/local-engine.ts` (registered on the local-engine registrar so R4 reads `activeRuns` directly; static path wins over the model-sync wildcard via find-my-way). Persists → 409 if `activeRuns.size > 0` (R4, surfaces active session keys) → `workspaceManager.restart(id)` for target (or all ready) workspaces. Pure `POST /api/model-sync/persist` seam kept server-internal.
  - Exported `activeRunCount()` from `local-engine.ts` for observability.

- **T5 — redacting wrapper + repoint UI:**
  - New `packages/server/src/server/routes/local-engine-redaction.ts`: pure `redactProvidersResponse(payload, isOwner)` + `redactErrorBody(body, isOwner)` + `REDACTED` constant. Redacts `key`/`apiKey`/`authorization` → `"[redacted]"`, sets `hasKey: true`, walks `options.headers` (Authorization by name + `/^(Bearer |Basic |oc_sk_|sk-|xai-)/` values). Owners get raw input unchanged. Provider objects copied (engine record not mutated). `model.capabilities` + `default` survive.
  - New `GET /api/local-engine/providers` route in `local-engine.ts`: fetches engine `/config/providers` server-side (`127.0.0.1:{port}`), verifies caller JWT via `deps.starGuardJwtHandler` + `isOwnerIdentity`, returns redacted payload for non-owners. 404 unknown workspace, 502 port unavailable. Raw engine route remains owner-only (R2).
  - `http-server.ts` wired `starGuardJwtHandler` into `registerLocalEngineRoutes` deps.
  - `packages/ui/src/lib/api-client.ts`: added `EngineProvidersResponse`/`EngineProviderResponse`/`EngineProviderModel` types + `serverApi.fetchEngineProviders(workspaceId)` (authenticated `request` helper attaches Bearer token).
  - `packages/ui/src/stores/session-api.ts` `fetchProviders` (~line 1082) repointed from `rootClient.config.providers()` → `response.data.providers` to `serverApi.fetchEngineProviders(instanceId)` → `response.providers`. Raw SDK engine route no longer called from UI. All mapping logic (limit/cost/variantKeys/`mergeCapabilities`/status/lastTested/errorDetails/availability) preserved.

- **Tests:** `service.test.ts` +6 T4 tests (111/111 server node:test suite); `local-engine-redaction.test.ts` 15 unit tests; `local-engine/__tests__/providers-route.test.ts` 3 bun:test integration tests; UI model-sync 85/85. Total 199/199, 0 fail.

- **Verification:** server typecheck exit 0; UI typecheck exit 0; `build --workspace @neuralnomads/codenomad` exit 0. Evidence in `evidences/model-picker-capability-source-reconciliation/` (SUMMARY.md updated with T4+T5 sections + AC-6/AC-8/AC-10 mapping; logs/typecheck-t4-t5.log, logs/build-t4-t5.log, logs/tests-t4-t5.log).

- `packages/ui/src/stores/session-models.ts` was NOT edited (pre-existing working-tree change preserved). No commit made; PMA to run post-task sync and final commit.

- Pre-existing macOS symlink failures in `local-engine/__tests__/workflows*.test.ts` (`/var` vs `/private/var` realpath) are unrelated to T4/T5 — verified by reproducing on committed 22eebbcab with T4/T5 changes stashed.

- Deferred to later tasks: T6 UI rendering + banner; T7 full QA + AC-11 live probe; T8 docs/codemap/stale annotation. Note: pre-existing `("unknown" as unknown as ModelCapabilities)` cast at `service.ts:800` (server removal path, not the picker capability path) is deferred to T7/T8.
