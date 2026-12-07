---
id: SCR-2026-12-05-004
title: "Local-engine model boundary: never send claude-code-rust/* to OpenCode sessions"
status: Implemented
date: 2026-12-05
author: product_manager
reviewer: product_owner (approved 2026-12-05 by explicit implementation directive); architect pre-sync complete 2026-12-05; BA pre-sync complete 2026-12-05
complexity: standard
track: implementation
slice: logic
origin_task: TASK-2026-12-05-016 (read-only diagnosis)
origin_error: "ProviderModelNotFoundError: Model not found: claude-code-rust/qwen4-max:latest"
---

# SCR-2026-12-05-004 — Local-engine model boundary

**Status: Approved by PO 2026-12-05.** This SCR is the truth anchor for the fix. No code is delivered by the SCR itself.

## 1. Problem and motivation

`claude-code-rust` is CodeNomad's provider ID for its local Claude Code (Rust) engine (`packages/ui/src/lib/local-engine.ts:11`, `catalogProvider()` at `:281-307`). No OpenCode config declares it. When the local engine is inactive (`useRustPlaygroundEngine: false` in `~/.config/codenomad/config.yaml:371`) but a session or recent-model list still holds a `claude-code-rust/*` selection, CodeNomad sends `{providerID: "claude-code-rust", modelID: "qwen4-max:latest"}` to `client.session.promptAsync`. OpenCode's `SessionPrompt.getModel()` throws `ProviderModelNotFoundError`. The model itself is fine — Ollama has `qwen4-max:latest`, and the Rust runner passes a bare model id via `--model` (`rust-runner.ts:487-493`).

This is a **provider-ID leak at the engine boundary**, not a qwen4-specific model problem and not a missing-provider config gap. It affects any local-engine model selection (qwen3.6, inkling-2-mini, muse-glimmer, qwen4, …).

Evidence is in `tasks/TASK-2026-12-05-016-diagnose-qwen4-claude-code-rust-model-not-found.md`. Hindsight memory was unreachable during diagnosis; no memory claims were used.

## 2. Goals and non-goals

**Goals**
1. A single shared boundary helper decides what model reference leaves the local-engine UI for an OpenCode session.
2. When the Rust engine is not active, `claude-code-rust/*` never reaches an OpenCode `promptAsync`, `session.command`, or `session.create` payload.
3. Stale persisted sessions, recent-model preferences, and history-loaded model info cannot re-seed the bad provider after an engine toggle.
4. Engine-on behaviour is unchanged: the Rust engine still receives its own model IDs.
5. Unit tests cover engine-on, engine-off, stale session, and unknown-local-model cases, and they are actually executed by the verification command.

**Non-goals**
- Changing Ollama or the Rust runner's model invocation.
- Declaring `claude-code-rust` as an OpenCode provider (it would not route to the Rust engine).
- Syncing `qwen4-max:latest` into the effective `~/.config/opencode/opencode.json` — tracked as a separate possible config/chore follow-up after verification.
- Changing model capability display, picker styling, or engine tool-gating.

## 3. Binding technical contract (architect pre-sync, 2026-12-05)

- **Helper:** `openCodeModelForSession(model, instanceProviders, rustCatalogModels)` exported from `packages/ui/src/lib/local-engine.ts`. Pure, no store imports, returns `ProviderModelRef | undefined`.
- **Engine active:** `instanceProviders.some(p => p.id === RUST_PROVIDER_ID)` — the materialized `providers()` signal. Single source of truth is `preferences().useRustPlaygroundEngine`; no new global state. Active → pass through unchanged.
- **Engine inactive + rust model:** map only when the raw Rust catalog reports a backing provider via `detailsFrom` (set by `catalog-enrich.ts`) **and** that provider is present in `instanceProviders`; otherwise drop so the engine default applies. Never infer a provider from the model ID string; never emit `claude-code-rust/*` across the boundary.
- **Non-rust model:** pass through unchanged.
- **Payload sites to guard:** `packages/ui/src/stores/session-actions.ts:461-479` (`promptAsync`), `:544-545` (`session.command`), `packages/ui/src/stores/session-api.ts:703-730` (`session.create`), and history re-seed at `session-api.ts:1312-1346`.
- **Persistence stays raw:** `updateSessionModel` (`session-actions.ts:817-847`) and agent model preferences keep the user's original selection so toggling the engine back on restores the Rust model. Recents (`session-models.ts:36-91`) stay self-guarded by `isModelValid`. Protection is at emit time.
- **Backing source:** a thin accessor `getRustCatalogModels(instanceId)` from `session-api.ts` returns the raw catalog models (with `detailsFrom`). `catalogProvider()` intentionally strips `detailsFrom` at the picker boundary and is unchanged.
- **Variants:** sent only on exact pass-through; mapped/dropped models omit the thinking variant.
- **Rust runner path:** `sendViaLocalEngine` passes a bare model id via `--model` and is unchanged.
- **No product copy/UX change:** the model picker display and i18n strings are untouched.

## 4. Acceptance criteria

- **AC-1:** `openCodeModelForSession` is exported from `local-engine.ts` with the three-way decision above.
- **AC-2:** With the engine inactive, no payload at `promptAsync`, `session.command`, or `session.create` contains a `claude-code-rust/*` providerID/modelID, regardless of source (fresh selection, persisted session, or recents). Engine-active pass-through is asserted unchanged.
- **AC-3:** Engine-active pass-through returns the original `{providerId:'claude-code-rust', modelId:<original>}`; the Rust path (`--model` bare id) still works unchanged, with a test proving pass-through.
- **AC-4:** Mapping to a real provider occurs only when the authoritative source (raw Rust catalog `detailsFrom`) names that provider **and** it is present in `instanceProviders`; unknown backing, or a backing absent from `instanceProviders`, is dropped — never guessed.
- **AC-5:** Given recents/history holding `{providerId:'claude-code-rust', modelId:'x'}`, after the engine is toggled off, building any OpenCode session payload maps or drops it — never re-seeds `claude-code-rust/*`. A test covers the history re-seed case.
- **AC-6:** Unit tests in `packages/ui/src/lib/local-engine.test.ts` cover five cases: engine on; engine off + Ollama-backed; engine off + unknown backing; stale persisted session; backing provider absent from `instanceProviders`. The package `test` script currently globs only `src/lib/model-sync/*.test.ts` and silently excludes `local-engine.test.ts`; extend it minimally to include the existing `local-engine.test.ts` and `local-engine-workflows.test.ts` (baseline: 41 tests pass), and record the explicit command in evidence.
- **AC-7:** `npm run typecheck` passes at the workspace root (covers UI + electron app); new and existing UI tests pass with a 100% pass rate.
- **AC-8:** Evidence packet at `evidences/TASK-2026-12-05-017/` with `SUMMARY.md` and `logs/`, tracing AC-1..AC-7. UI screenshots not required (no visual change).

## 5. Documentation impact

- Update `LOCAL_LLM_ADAPTER_IMPLEMENTATION_NOTES.md` with a short "engine boundary rule" section: `claude-code-rust` is local-engine-only; `openCodeModelForSession` maps/drops it at the OpenCode boundary; applied at all payload and re-seed sites.
- Update root `codemap.yml` with internals entries for `packages/ui/src/lib/local-engine.ts` (new public helper) and its test file, consistent with existing model-sync entries.
- Do not create `docs/features/local-engine/` or product docs — neither exists. Do not touch `docs/features/model-picker/` (SCR-2026-12-05-001 scope).

## 6. Approval and next gate

- **Status:** Implemented 2026-12-05. `TASK-2026-12-05-017` passed all ACs; QA and Tech Lead sign-offs recorded in the task file; evidence at `evidences/TASK-2026-12-05-017/`.
- **Next gate:** none. Follow-up (out of scope): config/chore to sync `ollama/qwen4-max:latest` into the effective OpenCode config if the mapped prefix is still rejected live.
- **Out of scope:** config sync of `qwen4-max:latest`; Rust runner changes; model picker visual work.
