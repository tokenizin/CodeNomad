---
id: TASK-2026-12-05-003
title: Implement model picker capability source reconciliation — T1+T2+T3 (core capability fix)
complexity: standard
track: implementation
slice: foundation
status: done
commit: 22eebbcab
assignee: developer
scr: SCR-2026-12-05-001
design: docs/features/model-picker/TECH_NOTES.md
origin: TASK-2026-12-05-002 (architect review)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-001-model-picker-capability-source-reconciliation.md` (approved).
2. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/TECH_NOTES.md` (architect design note — §1 contract, §3.2 decomposition, §4 risks/tests).
3. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-001-runtime-validate-model-picker-capability-wiring.md` (runtime evidence).
4. `/Users/alexshapiro/starworld/CodeNomad/AGENTS.md` (tooling: edit tool, square corners, i18n, file-length).
5. Current source (verify lines):
   - `packages/ui/src/stores/session-api.ts:1081,1106-1123,711-731`
   - `packages/ui/src/types/session.ts:148-155,204`
   - `packages/server/src/model-sync/service.ts:106-127,239-252,344-459`
   - `packages/server/src/model-sync/providers/catalog.ts:94-185`
   - existing provider impls e.g. `providers/opencode-go.ts`, `providers/openrouter.ts` for the pattern.

# Scope

Implement slices T1, T2, T3 from the design note. This is the core fix that resolves the user-reported complaint: `opencode`-provider models show no capability/tool-calling indication because the picker sources `capabilities` only from the model-sync cache.

## T1 — foundation: `mergeCapabilities` helper + strict types
- Create `packages/ui/src/lib/model-sync/capabilities.ts` exporting `mergeCapabilities(engine?: ModelCapabilities, cache?: ModelCapabilities): ModelCapabilities | undefined` per TECH_NOTES §1.2.
- Invariants I-1..I-5: engine primary; cache additive; missing cache must not erase engine caps; no silent downgrade; `undefined` only when both silent on every flag; strict typing, no `as any`/`"unknown" as ModelCapabilities`.
- Unit tests for the helper (engine-only, cache-only, both, both silent, explicit false vs undefined).

## T2 — core: add `opencode` to model-sync
- Add `opencode` to `PROVIDER_CONFIGS` (`packages/server/src/model-sync/service.ts:106-127`).
- Create `packages/server/src/model-sync/providers/opencode.ts` using `probeOpenAICompatibleModels` + catalog transform (`catalog.ts` pattern). Models.dev catalog is the list; live `/models` is availability probe only.
- Cache populates for `opencode`; no UI change in T2.

## T3 — logic: wire engine-primary merge into `fetchProviders`
- In `packages/ui/src/stores/session-api.ts:1106-1123`, replace `capabilities: syncEntry?.capabilities as any` with `capabilities: mergeCapabilities(model.capabilities, syncEntry?.capabilities)`.
- Remove the `as any` at line 1117. Ensure `model.capabilities` from the engine provider record is read and used (currently discarded).
- Preserve existing `limit`/`cost`/`status`/`lastTested`/`errorDetails`/`availability` behavior.
- Unit/integration coverage for the wired merge (at minimum a test asserting an `opencode` model with engine `toolcall:true` and no cache entry yields `capabilities.tools === true`).

# Out of scope (later tasks)

- T4 persistence target + reload, T5 redaction wrapper, T6 UI rendering + banner, T7 full QA suite + AC-11 live probe, T8 docs/codemap/stale annotation. Do NOT implement those here. Do NOT edit `packages/ui/src/stores/session-models.ts` (pre-existing working-tree change on branch `starwarp`) beyond what T3 requires in `session-api.ts`.

# Acceptance criteria (traceable to SCR)

- **AC-1** — For a listed `opencode` model with engine `capabilities.toolcall:true`, the picker model object has `capabilities.tools === true` even when model-sync has no cache entry. (T3 + test)
- **AC-2** — A missing model-sync cache entry does not set `capabilities` to undefined/empty when the engine provides `capabilities.toolcall`/`reasoning`/`attachment`. (T1/T3 + test)
- **AC-4** — `opencode` is added to `PROVIDER_CONFIGS`; model-sync caches `opencode` status/availability. (T2 + test)
- **AC-5** — No `as any`/`"unknown" as ModelCapabilities` in the capability path; strict typing. (T1/T3; grep assertion in tests)
- **AC-10 (partial)** — Unit tests for `mergeCapabilities` and the wired `fetchProviders` merge pass at 100%.

# Constraints

- 100% automated test pass rate. No failing/skipped tests.
- Use `edit` tool for modifying existing files; `write` only for new files.
- Do not commit. PMA will orchestrate the post-task sync (tech_lead review) and the final commit.
- Redact secrets in any evidence; do not print API key values.
- Run typecheck/build per `codemap.yml` commands: `npm run typecheck --workspace @neuralnomads/codenomad` and `npm run build --workspace @neuralnomads/codenomad`.
- Note pre-existing modified file `packages/ui/src/stores/session-models.ts` in the working tree; do not revert or clobber it.

# Evidence packet

Produce under `evidences/model-picker-capability-source-reconciliation/`:
- `SUMMARY.md` — what was implemented and how evidence maps to AC-1, AC-2, AC-4, AC-5, AC-10.
- `logs/` — typecheck, build, test output.
- `screenshots/` — not mandatory for this non-UI slice, but include a picker dev-harness screenshot if easy.

# Definition of done

- T1+T2+T3 implemented; typecheck + build + tests pass 100%; evidence packet produced; no commit yet; report handed to PMA for post-task sync.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- T1 `mergeCapabilities` + `engineCapabilitiesFromSdk` + `cacheCapabilitiesFromRecord` shipped in `packages/ui/src/lib/model-sync/capabilities.ts` (strict typing, no `as any`); 20 unit tests in `capabilities.test.ts` cover I-1..I-5, §1.3 unknown-vs-false, both adapters, the T3 wired composition, and an AC-5 grep assertion.
- T2 `opencode` provider shipped in `packages/server/src/model-sync/providers/opencode.ts` (catalog-first + `probeOpenAICompatibleModels` against `https://opencode.ai/inference/openai/v1/models`, Bearer `OPENCODE_API_KEY`); wired into `service.ts` PROVIDER_CONFIGS + `fetchProviderModels` dispatch and `index.ts` exports; `additional-providers.test.ts` registers `opencode` (2-model fixture + CASES + probe) and the provider-count assertion is corrected to 21 (fixes a pre-existing 20-vs-19 failure and accounts for opencode).
- T3 `packages/ui/src/stores/session-api.ts:1125-1128` now calls `mergeCapabilities(engineCapabilitiesFromSdk(model.capabilities), cacheCapabilitiesFromRecord(syncEntry?.capabilities))`; the `as any` on the capabilities line is removed; engine `model.capabilities` is no longer discarded. `limit`/`cost`/`status`/`lastTested`/`errorDetails`/`availability` behavior preserved.
- Verification: UI capabilities 20/20, UI model-sync suite 85/85, server model-sync 75/75, `typecheck` (server + ui) exit 0, `build --workspace @neuralnomads/codenomad` exit 0. Evidence in `evidences/model-picker-capability-source-reconciliation/` (SUMMARY.md + logs/).
- `packages/ui/src/stores/session-models.ts` was NOT edited (pre-existing working-tree change preserved).
- No commit made; PMA to run post-task sync and final commit.
- Deferred to later tasks: T4 persistence+reload, T5 redaction wrapper, T6 UI rendering+banner, T7 full QA+AC-11 live probe, T8 docs/codemap/stale annotation. Note: pre-existing `("unknown" as unknown as ModelCapabilities)` at `service.ts:800` (server removal path, not the picker capability path) is deferred to T7/T8.
