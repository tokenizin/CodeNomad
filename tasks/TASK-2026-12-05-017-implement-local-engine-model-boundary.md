---
id: TASK-2026-12-05-017
title: Implement local-engine model boundary helper (claude-code-rust must never reach OpenCode)
complexity: standard
track: implementation
slice: logic
status: done
assignee: developer
scr: SCR-2026-12-05-004
origin: TASK-2026-12-05-016 (read-only diagnosis); PO-approved implementation directive 2026-12-05
depends_on: none
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-004-local-engine-model-boundary.md` — approved; **§3 is the binding technical contract from architect pre-sync; §4 is the AC set from BA pre-sync**.
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-016-diagnose-qwen4-claude-code-rust-model-not-found.md` — diagnosis and evidence.
3. `/Users/alexshapiro/starworld/CodeNomad/codemap.yml` and `packages/ui/codemap.yml` if present.
4. `packages/ui/src/lib/local-engine.ts`, `packages/ui/src/lib/local-engine.test.ts`, `packages/ui/src/stores/session-actions.ts`, `packages/ui/src/stores/session-api.ts`, `packages/ui/src/stores/session-models.ts`, `packages/ui/src/stores/preferences.tsx`.
5. `packages/server/src/local-engine/catalog-enrich.ts` (authoritative `detailsFrom` backing provider).

# Scope

IMPLEMENTATION. UI-store logic only. Do NOT: touch the Rust runner or Ollama; declare `claude-code-rust` in any OpenCode config; sync `qwen4-max:latest` into `~/.config/opencode/opencode.json`; change picker visuals, copy, or i18n; commit (PMA/Tech Lead own commit authority).

# Deliverables

1. **Helper** in `packages/ui/src/lib/local-engine.ts`:
   ```ts
   export function openCodeModelForSession(
     model: { providerId: string; modelId: string } | undefined,
     instanceProviders: Array<{ id: string }> | undefined,
     rustCatalogModels: Array<{ id: string; detailsFrom?: string }> | undefined,
   ): { providerId: string; modelId: string } | undefined
   ```
   Semantics exactly per SCR §3: pass-through when engine active; map only when raw Rust catalog `detailsFrom` names a backing provider that is also present in `instanceProviders`; otherwise drop (`undefined`); non-rust models pass through unchanged. Pure, no store imports, no invented providers.
2. **Accessor** `getRustCatalogModels(instanceId)` exported from `session-api.ts`, returning `rustCatalogs.get(instanceId)?.models ?? []` (raw `RustCatalogModel[]` with `detailsFrom`).
3. **Wire all payload sites:**
   - `session-actions.ts:461-479` (`sendMessage` → `promptAsync`): build `model: {providerID, modelID}` from the resolved ref; omit when undefined.
   - `session-actions.ts:544-545` (`session.command`): `body.model = "<providerId>/<modelId>"` from the resolved ref; omit when undefined.
   - `session-api.ts:703-730` (`session.create`): keep `{providerID, id}` shape and `isModelValid` guard; resolve through helper before assigning.
   - `session-api.ts:1312-1346` (history re-seed): resolve re-seeded `info.providerID/modelID` through the helper; fall back to the existing session model when undefined.
   - Variant/thinking keys: send only on exact pass-through (unmapped model keeps its raw provider); omit when mapped or dropped.
4. **Leave unchanged:** `updateSessionModel` (`session-actions.ts:817-847`), agent model preferences, recents (`session-models.ts:36-91`), local `ses_lcl_` session paths, `sendViaLocalEngine` bare `--model` path, `catalogProvider()`.
5. **Tests** in `packages/ui/src/lib/local-engine.test.ts` (`node:test` + `node:assert/strict`, pure functions): five cases — engine on; engine off + Ollama-backed; engine off + unknown backing; stale persisted session; backing provider absent from `instanceProviders`.
6. **Test script** `packages/ui/package.json`: extend the `test` glob so `local-engine.test.ts` and `local-engine-workflows.test.ts` are included (baseline 41 tests pass today). Minimal explicit file list preferred over a broad `src/lib/**/*.test.ts` glob to avoid pulling unrelated suites into this fix; document the decision in `SUMMARY.md`.
7. **Docs:** add the "engine boundary rule" paragraph to `LOCAL_LLM_ADAPTER_IMPLEMENTATION_NOTES.md`; add `codemap.yml` internals entries for the new exported helper and its test file.

# Acceptance criteria

- **AC-1:** `openCodeModelForSession` exported from `local-engine.ts` implementing pass-through / map / drop exactly as in SCR §3.
- **AC-2:** With the engine inactive, no `claude-code-rust/*` appears in `promptAsync`, `session.command`, or `session.create` payloads, regardless of source; engine-active pass-through unchanged.
- **AC-3:** Engine-active returns the original ref unchanged; Rust `--model` path unaffected; pass-through test included.
- **AC-4:** Map only when raw catalog `detailsFrom` names a provider also present in `instanceProviders`; unknown backing or missing provider drops, never guesses.
- **AC-5:** Stale recents/history cannot re-seed `claude-code-rust/*` into an OpenCode payload after toggle; history re-seed test included.
- **AC-6:** Five unit tests added and actually executed; test script extended; baseline `local-engine.test.ts` + `local-engine-workflows.test.ts` still green (41/41).
- **AC-7:** `npm run typecheck` (root) exits 0; `npm run test --workspace @codenomad/ui` exits 0 with 100% pass rate and no skipped tests.
- **AC-8:** Evidence packet at `/Users/alexshapiro/starworld/CodeNomad/evidences/TASK-2026-12-05-017/` with `SUMMARY.md` (AC trace + test-script decision) and `logs/` (typecheck and test output). No screenshots — no visual change.

# Verification commands

```bash
cd /Users/alexshapiro/starworld/CodeNomad/packages/ui
node --import tsx --test src/lib/local-engine.test.ts src/lib/local-engine-workflows.test.ts
npm run test --workspace @codenomad/ui
cd /Users/alexshapiro/starworld/CodeNomad
npm run typecheck
```

Capture all output into `evidences/TASK-2026-12-05-017/logs/`.

# Constraints

- Do not stage or commit. Unrelated uncommitted work exists in the worktree (`tasks/TASK-2026-12-05-007...`, SCR-002, tasks 009–013, 016); leave it untouched.
- No secrets in output. No restarts of CodeNomad/OpenCode. No `ollama pull`.
- If a required change is ambiguous or blocked, stop and report to PMA instead of guessing.

# Definition of done

All ACs satisfied, tests/typecheck green, evidence packet complete, docs/codemap updated, task file's Post Implementation Task Updates filled. Report handed back to PMA for post-task sync.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- `openCodeModelForSession` is exported from `packages/ui/src/lib/local-engine.ts` as a pure function (no store imports) implementing the three-way decision: pass-through when engine active or non-rust model; map to backing provider when raw catalog `detailsFrom` names a provider present in `instanceProviders`; drop otherwise.
- `getRustCatalogModels(instanceId)` is exported from `packages/ui/src/stores/session-api.ts`, returning the raw `RustCatalogModel[]` with `detailsFrom` preserved.
- All four payload/re-seed sites resolve through the helper before emitting: `promptAsync` (`session-actions.ts`), `session.command` (`session-actions.ts`), `session.create` (`session-api.ts`), and history re-seed (`session-api.ts`). The thinking variant is sent only on exact pass-through (unmapped model); omitted when mapped or dropped.
- `updateSessionModel`, agent model preferences, recents, local `ses_lcl_` session paths, `sendViaLocalEngine` bare `--model` path, and `catalogProvider()` are unchanged — persistence stays raw, protection is at emit time.
- Seven unit tests added to `local-engine.test.ts` (5 required cases + 2 edge cases for non-rust pass-through and undefined model), all executed and passing.
- Test script in `packages/ui/package.json` extended with an explicit file list (not a broad glob) to include `local-engine.test.ts` and `local-engine-workflows.test.ts`.
- `LOCAL_LLM_ADAPTER_IMPLEMENTATION_NOTES.md` updated with an "Engine boundary rule" section; `codemap.yml` updated with internals entries for the helper and its test file.
- Verification: 48/48 local-engine tests pass (41 baseline + 7 new); 154/154 workspace tests pass; `npm run typecheck` exits 0. Logs in `evidences/TASK-2026-12-05-017/logs/`.
- Pre-existing discrepancy fixed: `codemap.yml` had invalid YAML (unquoted colon in the capability-icons description) — quoted the string to make the file parseable.

# Post-Task Sync & Closure (PMA, 2026-12-05)

- **QA Engineer (role: independent evidence/test verification):** APPROVE. Re-ran all three commands live — 48/48 direct local-engine tests, 154/154 workspace tests, 0 skips/failures, `npm run typecheck` exit 0. Confirmed the 7 new tests assert distinct contract branches, the script includes both local-engine test files, and the evidence packet is complete and secret-free.
- **Tech Lead (role: technical review and direct-path commit authority):** APPROVE. Diff matches SCR §3; all four wiring sites correct; payload shapes, variant gating, persistence and Rust runner paths preserved; docs/codemap accurate; codemap YAML fix valid and scoped. No blocking risks.
- **PMA closure:** AC-1..AC-8 verified. Documentation closure confirmed (adapter notes + codemap; no new product docs). Evidence packet accepted. Marked `done`; SCR-2026-12-05-004 marked `Implemented`.
- **Known follow-up (out of scope):** the effective `~/.config/opencode/opencode.json` still lacks `ollama/qwen4-max:latest`; a config/chore task should be scheduled if a live prompt with the mapped prefix is still rejected.
