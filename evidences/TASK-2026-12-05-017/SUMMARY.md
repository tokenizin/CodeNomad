# TASK-2026-12-05-017 — Local-engine model boundary helper

## What was tested

Implementation of `openCodeModelForSession` — a pure helper that prevents `claude-code-rust/*` from reaching OpenCode session payloads when the local engine is inactive. Verified via:

1. **Direct test execution** — `node --import tsx --test src/lib/local-engine.test.ts src/lib/local-engine-workflows.test.ts` (48 tests, 41 baseline + 7 new, all pass, 0 skip).
2. **Workspace test suite** — `npm run test --workspace @codenomad/ui` (154 tests, all pass, 0 skip).
3. **Root typecheck** — `npm run typecheck` (UI + electron-app, exit 0).

Logs are in `logs/`. No screenshots — no visual change.

## Acceptance criteria traceability

| AC | Status | Evidence |
|----|--------|----------|
| **AC-1** `openCodeModelForSession` exported from `local-engine.ts` with pass-through / map / drop | ✅ | Helper at `local-engine.ts:25-56`; five required tests + 2 edge-case tests in `local-engine.test.ts` |
| **AC-2** Engine inactive: no `claude-code-rust/*` in `promptAsync`, `session.command`, or `session.create` | ✅ | All three sites resolve through the helper before building the payload; when the helper drops, the `model` field is omitted entirely. See wiring in `session-actions.ts:464-486` (promptAsync), `session-actions.ts:557-572` (session.command), `session-api.ts:732-742` (session.create) |
| **AC-3** Engine-active pass-through returns original ref unchanged; Rust `--model` path unaffected | ✅ | Helper returns `{providerId: model.providerId, modelId: model.modelId}` when engine active; `sendViaLocalEngine` bare `--model` path unchanged (not touched). Test: "engine on: rust model passes through unchanged" |
| **AC-4** Map only when raw catalog `detailsFrom` names a provider present in `instanceProviders`; unknown/missing drops | ✅ | Helper checks `rustCatalogModels.find(m => m.id === model.modelId)?.detailsFrom` then verifies `providers.some(p => p.id === backingProvider)`. Tests: "Ollama-backed", "unknown backing", "backing provider absent" |
| **AC-5** Stale recents/history cannot re-seed `claude-code-rust/*` after toggle | ✅ | History re-seed at `session-api.ts:1343-1364` resolves through helper before setting `session.model`; falls back to `existingSession.model` when dropped. Test: "stale persisted session" |
| **AC-6** Five unit tests added and executed; test script extended; baseline 41/41 green | ✅ | 7 tests added (5 required + 2 edge cases). Test script extended to include `local-engine.test.ts` and `local-engine-workflows.test.ts`. Baseline 41 → 48 (all pass). Full workspace suite: 154/154 pass, 0 skip |
| **AC-7** `npm run typecheck` exits 0; `npm run test --workspace @codenomad/ui` exits 0, 100% pass, no skips | ✅ | See `logs/typecheck.txt` (exit 0) and `logs/workspace-test.txt` (154 pass, 0 fail, 0 skip) |
| **AC-8** Evidence packet with SUMMARY.md and logs/ | ✅ | This file + `logs/local-engine-tests-direct.txt`, `logs/workspace-test.txt`, `logs/typecheck.txt` |

## Test-script decision

The package `test` script previously globbed only `src/lib/model-sync/*.test.ts` (106 tests), silently excluding `local-engine.test.ts` and `local-engine-workflows.test.ts` (41 tests). Per the task directive, I extended it with an **explicit file list** rather than a broad `src/lib/**/*.test.ts` glob:

```
node --import tsx --test src/lib/model-sync/*.test.ts src/lib/local-engine.test.ts src/lib/local-engine-workflows.test.ts
```

**Rationale:** A broad glob would pull in 11 other test suites in `src/lib/` (directory-browser-discovery, event-source-handlers, local-llm-providers, message-timing, notifications-storage, pasted-text-display, prompt-display-metadata, remote-access-addresses, thread-totals, ui-skin) that are not related to this fix and were not part of the baseline. The explicit list keeps the test surface minimal and deterministic for this change, matching the SCR's "extend it minimally" directive. The two local-engine test files are listed by name so they are always included regardless of glob behavior.

After extension: 154 tests (106 model-sync + 48 local-engine), all pass, 0 skip.

## Files changed

| File | Change |
|------|--------|
| `packages/ui/src/lib/local-engine.ts` | Added `openCodeModelForSession` helper (pure, no store imports) |
| `packages/ui/src/lib/local-engine.test.ts` | Added `openCodeModelForSession` import + 7 test cases (5 required + 2 edge cases) |
| `packages/ui/src/stores/session-api.ts` | Added `getRustCatalogModels` accessor; imported `openCodeModelForSession` + `RustCatalogModel`; wired `session.create` and history re-seed sites; exported `getRustCatalogModels` |
| `packages/ui/src/stores/session-actions.ts` | Imported `openCodeModelForSession` + `getRustCatalogModels`; wired `promptAsync` and `session.command` sites with pass-through-only variant logic |
| `packages/ui/package.json` | Extended `test` script with explicit local-engine test file list |
| `LOCAL_LLM_ADAPTER_IMPLEMENTATION_NOTES.md` | Added "Engine boundary rule" section |
| `codemap.yml` | Added internals entries for `local-engine.ts` and `local-engine.test.ts`; fixed pre-existing YAML invalidity (unquoted colon in capability-icons description) |

## Pre-existing discrepancy noted

`codemap.yml` had invalid YAML before this task (unquoted colon in the `capability-icons.tsx` description: "rendering: unknown chip"). Fixed by quoting the description string. The `nomadworks_validate` tool still reports many pre-existing issues (missing codemaps for most directories, unindexed root files, Rule of Local Knowledge violations on pre-existing entries) — all out of scope for this task.
