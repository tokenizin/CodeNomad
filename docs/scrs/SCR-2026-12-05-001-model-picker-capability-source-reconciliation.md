---
id: SCR-2026-12-05-001
title: "Model picker capability source reconciliation (engine capabilities vs model-sync cache)"
status: Implemented
date: 2026-12-05
author: product_manager
reviewer: product_owner (approved 2026-12-05); architect review complete (TASK-2026-12-05-002)
complexity: standard
track: spec
slice: foundation
origin_task: TASK-2026-12-05-001 (runtime validation)
origin_findings: /Users/alexshapiro/starworld/TokenizinAgency/tasks/todo/TASK-2026-12-04-006-investigate-model-picker-capability-plugin-mcp-tool-calling.md
---

# SCR-2026-12-05-001 — Model picker capability source reconciliation

**Status: Implemented (2026-12-05).** All 12 ACs verified PASS across T1–T8. Commits: 22eebbcab (T1-T3), 90873a3bf (T4-T5), 7b54f8fb0 (T6), final closure commit (T7/T8). Architect review complete (`TASK-2026-12-05-002`); design in `docs/features/model-picker/TECH_NOTES.md`.

## 1. Deliverables

- This SCR (`docs/scrs/SCR-2026-12-05-001.md`) — truth anchor for the fix bundle.
- Architect design note (to be created) defining the authoritative capability source for `source:"api"` live-probed providers and the model-sync cache's additive role.
- Implementation task (after approval) — developer; tests; docs.

No application code is delivered by this SCR.

## 2. Problem and motivation

Runtime validation (`TASK-2026-12-05-001`) confirmed:

- The OpenCode engine `/config/providers` correctly reports `opencode` models with `capabilities.toolcall: true`, `reasoning: true`, and `limit.context` (e.g. ~1,000,000). 82 models; 50 at ~1.0M context, all `toolcall:true`.
- The model picker (`packages/ui/src/stores/session-api.ts:1106-1123`) builds each listed model with `limit` and `cost` from the engine, but `capabilities` **exclusively from the CodeNomad model-sync cache** (`/api/model-sync/cached`).
- `opencode` is **not in `PROVIDER_CONFIGS`** (`packages/server/src/model-sync/service.ts:106-127`) → never synced → cache has 0 `opencode/*` entries → `syncEntry?.capabilities` is `undefined` → the picker shows no capability icons and no tool-calling indication, even though the engine knows the model supports tool calling.
- Plugin and MCP are global per engine instance + per agent, model-independent, and fully present (7 plugins incl. `roster.mjs`/`codenomad.ts`/NomadWorks; 13 MCP servers, 9 connected / 4 failed). They are not gated by the picker.
- Session create body (`session-api.ts:711-731`) is `{agent, model:{providerID, id}}`; no `tools`/`mcp`/`plugin`. Tool calling is gated at the engine/agent level by `agent.tools`/`permission`/`mcp` + the model's real `toolcall`.

So the user-visible complaint ("listed models are not provided with capability / plugin / MCP / tool-calling") is, for the `opencode` provider, a **UI display defect**: the picker ignores the engine's `capabilities.toolcall` and falls back to an empty model-sync cache. The engine would offer tools for these models with a permissive agent; the picker just never tells the user that.

Secondary defects found:
- `opencode` persistence double-break: not in `PROVIDER_CONFIGS`, and `~/starworld/opencode.json` has no `opencode` provider key → `persistSyncedModelsToConfig` would skip it (`service.ts:384-388`); no engine reload after persist.
- 4 MCP servers failed (HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main) — independent of the picker, but degrades the agent tool surface.
- `/config/providers` exposes the live `opencode` API key (`oc_sk_…`) — consider redaction for non-owner callers.
- Stale prior claims (TokenizinAgency `TASK-2026-12-02-009` / `BLOCKER.md` / `DISCUSSION-001`) that `OPENCODE_CONFIG_CONTENT` replaces `plugin[]` with only `codenomad.ts` are superseded: current `buildOpencodeConfigContent` merges + appends; effective `plugin[]` retains all 7 parent plugins.

## 3. Goals and non-goals

**Goals**
1. Picker capability flags reflect the engine's authoritative `capabilities.toolcall`/`reasoning`/`attachment`/modalities for every listed model, including `source:"api"` live-probed providers not covered by model-sync.
2. `opencode` is a first-class synced provider (or, if deliberately excluded, that exclusion is documented and the UI still shows engine capabilities).
3. Persistence (if retained) writes to the effective workspace config for providers present, does not silently skip, and reloads the engine; plugin/MCP stay out of scope.
4. Stale docs corrected; regression tests cover the capability-source contract.
5. UI does not imply plugin/MCP from listing; shows `unknown` vs `false` distinctly; plugin/MCP shown as global agent/workspace facts.

**Non-goals**
- Changing how the engine gates tool calling (agent `tools`/`permission`/`mcp`) — that is correct and stays.
- Adding per-model plugin attachment or per-model MCP registration — plugins/MCP are model-independent by design.
- Fixing the 4 failed MCP servers in this SCR (tracked separately).
- Changing provider routing, throttling, or model-throttle.

## 4. Exact product behaviour

### 4.1 Capability source of truth
- The picker's per-model `capabilities` MUST be derived from the engine `/config/providers` `model.capabilities` as the primary source. The model-sync cache is an **additive** source for status/availability/last-tested/error-details and may override only when it has a positive entry; a missing cache entry MUST NOT erase engine capabilities.
- When model-sync has a cached entry, its `capabilities` may refine (e.g. availability) but MUST NOT downgrade a `toolcall:true` engine model to no tool-calling indication without an explicit availability block.
- `unknown` (no engine capabilities and no cache) MUST be displayed distinctly from `false` (engine/cache says tool calling not supported).

### 4.2 `opencode` provider coverage
- Add `opencode` to `PROVIDER_CONFIGS` so model-sync caches status/availability, OR document that `source:"api"` providers are sync-exempt and the UI relies on engine capabilities. Either way, the listed `opencode` models show correct capabilities.

### 4.3 Persistence (if retained)
- `persistSyncedModelsToConfig` must write `tool_call`/`reasoning`/`attachment`/`limit` for the effective workspace config; must not skip a provider solely because it is absent from a shared `opencode.json` (create/extend the provider entry, or write workspace-local config); must trigger engine reload/restart; must keep plugin/MCP untouched.
- `findOpencodeJson()` target must match the config the running engine actually reads.

### 4.4 Plugin and MCP display
- The picker MUST NOT imply plugin or MCP availability per model. Plugin list and MCP registration are global per engine instance + per agent and shown as such (agent/workspace facts), not per-model.

### 4.5 Secret hygiene
- `/config/providers` MUST NOT expose the `opencode` API key value to non-owner callers; redact `key` (and any secret) in responses to non-owner sessions.

### 4.6 Stale documentation
- Prior records claiming `OPENCODE_CONFIG_CONTENT` replaces `plugin[]` with only `codenomad.ts` are superseded; update or annotate them. Add a regression test asserting effective `plugin[]` contains all parent plugins + `codenomad.ts`.

## 5. Acceptance criteria

Each criterion is observable/testable. Evidence is captured by the implementation task.

- **AC-1 — Engine capabilities shown.** For a listed `opencode` model with engine `capabilities.toolcall:true`, the picker shows tool-calling capability, even when model-sync has no cache entry for `opencode`.
- **AC-2 — No silent downgrade.** A missing model-sync cache entry does not set `capabilities` to undefined/empty when the engine provides `capabilities.toolcall`/`reasoning`/`attachment`.
- **AC-3 — `unknown` vs `false`.** The picker distinguishes `unknown` (no capability data from either source) from `false` (capability explicitly not supported) in display and in the model object.
- **AC-4 — `opencode` coverage.** Either `opencode` is added to `PROVIDER_CONFIGS` (cache populated) or `source:"api"` providers are documented as sync-exempt and AC-1 holds for all such providers.
- **AC-5 — No `as any` for capabilities.** Capability typing is strict; no `as any`/`"unknown" as ModelCapabilities` escapes the type system.
- **AC-6 — Persistence target + reload.** If persistence is retained, `persistSyncedModelsToConfig` writes to the effective workspace config for the target provider, does not skip absent providers, reloads the engine, and `GET /config` reflects the change. Plugin/MCP untouched.
- **AC-7 — Plugin/MCP not per-model.** The picker and model object do not claim plugin or MCP availability per model; plugin/MCP remain global/agent-scoped.
- **AC-8 — Secret redaction.** `/config/providers` does not return the `opencode` API key value to non-owner callers.
- **AC-9 — Stale docs corrected.** `TASK-2026-12-02-009` / `BLOCKER.md` / `DISCUSSION-001` claims about plugin replacement are annotated or updated; a regression test asserts effective `plugin[]` retains parent plugins + `codenomad.ts`.
- **AC-10 — Tests.** Unit tests for `session-api.ts` capability fallback, `persistSyncedModelsToConfig` provider-skip + `findOpencodeJson`, `catalogCapabilities`; integration test picker→engine `prompt_async`→MCP for a `toolcall:true` model.
- **AC-11 — Live tool-calling probe.** A live prompt to the reported listed model with a permissive agent executes a tool (confirming AC-7 of the investigation). May be deferred to the implementation task's evidence.
- **AC-12 — Documentation closure.** Architect design note defines the capability-source-of-truth contract; relevant docs/codemaps updated; no invented docs.

## 6. Documentation impact

- Create architect design note for capability source of truth (engine `/config/providers` primary; model-sync additive).
- Update/annotate stale TokenizinAgency records (`TASK-2026-12-02-009`, `BLOCKER.md`, `DISCUSSION-001`) re plugin merge+append.
- Update CodeNomad codemap if model-sync/picker entrypoints change.
- No product overview/features list exists in CodeNomad; do not invent.

## 7. Open questions for architect review

1. Is model-sync cache the right place for `opencode` status/availability, or should `source:"api"` providers be sync-exempt and rely solely on engine capabilities?
2. Should `persistSyncedModelsToConfig` create/extend provider entries in a workspace-local config, or is persistence out of scope for `source:"api"` providers?
3. What is the exact redaction policy for `/config/providers` `key` (owner vs non-owner)?
4. Should the picker show a separate "plugin/MCP available for this agent" banner independent of model choice?

## 8. Approval

- **Status:** Implemented 2026-12-05. All 12 ACs verified PASS across T1–T8.
- **Next gate:** none. SCR closed. Follow-up: SCR-2026-12-05-002 (failed MCP servers) is a separate draft SCR.
- **Out of scope:** failed MCP server fixes (separate SCR-2026-12-05-002), engine tool-gating changes, per-model plugin/MCP.
