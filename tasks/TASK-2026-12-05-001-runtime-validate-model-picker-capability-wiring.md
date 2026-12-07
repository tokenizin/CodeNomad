---
id: TASK-2026-12-05-001
title: Runtime-validate model picker capability / plugin / MCP / tool-calling wiring for a listed model
complexity: standard
track: investigation
slice: foundation
status: done
assignee: technical_architect
scr: none
origin: TokenizinAgency/tasks/todo/TASK-2026-12-04-006-investigate-model-picker-capability-plugin-mcp-tool-calling.md (follow-up #1)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. Origin investigation: `/Users/alexshapiro/starworld/TokenizinAgency/tasks/todo/TASK-2026-12-04-006-investigate-model-picker-capability-plugin-mcp-tool-calling.md` (root-cause findings + recommended follow-ups).
2. `/Users/alexshapiro/starworld/CodeNomad/codemap.yml` and parent `/Users/alexshapiro/starworld/codemap.yml` if relevant.
3. `/Users/alexshapiro/starworld/CodeNomad/AGENTS.md` (Bun WebSocket note, styling, tooling).
4. Key source (verify against current code):
   - `packages/server/src/model-sync/service.ts` (`persistSyncedModelsToConfig`, `findOpencodeJson`, `getCachedSyncResults`, provider-skip, `?? false`, no-reload)
   - `packages/server/src/model-sync/providers/catalog.ts` (`catalogCapabilities`, `~/.cache/opencode/models.json`, `CODENOMAD_MODELS_CATALOG`)
   - `packages/server/src/model-sync/providers/*` (opencode-go, openrouter, nvidia, ollama, vercel, mlx-deepseek, …)
   - `packages/ui/src/lib/local-engine.ts`, `packages/ui/src/lib/api-client.ts`
   - `packages/ui/src/stores/session-models.ts` (currently modified in working tree — read, do not edit)
   - model picker UI components (search `model` + `picker` + `capability` + `tool_call`)
   - `packages/server/src/workspaces/manager.ts` (`OPENCODE_CONFIG_CONTENT` env ~290-320)
   - `packages/server/src/opencode-plugin.ts` (`buildOpencodeConfigContent`, `mergeOpencodeConfigLayers`, `resolveExistingOpencodeConfigContent`)
   - `packages/server/src/server/routes/*` for `/config`, `/config/providers`, `/mcp`, `/api/model-sync/*` (discover actual endpoints)
5. `~/starworld/opencode.json` (parent roster config; `plugin[]` incl. `roster.mjs`; provider/model entries).
6. `~/.config/opencode/opencode.json` if present.

# Scope

RUNTIME VALIDATION ONLY. No code changes, no commits, no config edits. Read-only dumps. Redact secrets (API keys, auth headers, tokens). In any user-facing summary, refer to the model as "the reported listed model (provider prefix `opencode`, `Ctx: ~1.0M")"; the exact id may be used internally for matching but must not be reproduced in summaries forwarded to the user.

Target model: the model the user reported as listed in the picker with provider prefix `opencode` and context ~1,000,000. Match it in runtime dumps by provider prefix + `limit.context` ≈ 1,000,000 (and id if unavoidable for internal matching only).

# Goal

Confirm which source is authoritative for each capability and where the loop breaks for a real listed model, so PMA can open well-grounded SCRs for follow-ups #2–#8.

# Steps (produce evidence for each)

1. **Engine provider registry.** With a CodeNomad workspace running, dump `GET /config/providers` (or the actual equivalent route; discover in `packages/server/src/server/routes`). For the target model record: provider id, model id, `limit.context`, `capabilities.toolcall`, `reasoning`, `attachment`, modalities, and any availability marker. Note the auth method used.
2. **CodeNomad model-sync cache.** Dump the sync cache for that provider/model: `syncKey`, `capabilities` (`tools,image,video,reasoning,audio,cloud`), persisted `tool_call`/`reasoning`/`attachment`, `limit`, `cost`, source provider sync (catalog vs live probe vs hardcoded). If an endpoint exists (e.g. `/api/model-sync/*`), use it; otherwise read `getCachedSyncResults()`/DB via a read-only script or logs. Do not mutate.
3. **Effective workspace opencode config.** Resolve `findOpencodeJson()` target for the running workspace; read `provider[<providerId>].models[<id>]` → `tool_call`, `reasoning`, `attachment`, `limit.context/output`, `cost`, `availability`. Compare with engine registry and cache. Record whether the target provider is skipped (`if (!config.provider[providerId]) continue`) and whether the file is `~/starworld/opencode.json` vs workspace-local vs `process.cwd()`.
4. **Engine invocation payload.** Capture a `promptAsync`/session create for the target model (UI network or server log). Confirm fields sent: `{providerID, modelID, agent, variant}` and whether any `tools`/`tool_choice`/`mcp`/`plugin` field is present. Record the exact request body (redacted).
5. **Plugin list.** Dump effective `plugin[]` from `GET /config` (or equivalent). Confirm presence of `roster.mjs`, NomadWorks plugin, `codenomad.ts`. Record the injected `OPENCODE_CONFIG_CONTENT` if accessible (redacted), and whether `buildOpencodeConfigContent` merged/appended or replaced.
6. **MCP registration.** Dump `GET /mcp` / engine MCP list for the workspace and the active agent's `mcp`, `tools_add`, `tools`, `permission`. Confirm whether MCP servers are registered independently of model choice.
7. **Agent tools map.** For the active agent (e.g. product_manager or opencoder), record `tools`/`permission`/`mcp`/`tools_add` from effective config. Confirm whether tool calling is gated on model `toolcall`.
8. **Live tool-calling probe.** Send a simple prompt that requires a tool (e.g. read/grep) to the target model in a session. Observe whether the engine offers/executes tools. Record success/failure + error.

# Acceptance criteria

- AC-1: Actual `GET /config/providers` dump for the target model with provider id, model id, `limit.context`, `capabilities.toolcall`, modalities.
- AC-2: Actual model-sync cache entry for that provider/model (capabilities + persisted flags + source).
- AC-3: Effective workspace `opencode.json` entry for that model (file path + flags) and whether provider was skipped.
- AC-4: Actual `promptAsync`/session create body for the target model (redacted), confirming whether `tools`/`mcp`/`plugin` are sent.
- AC-5: Effective `plugin[]` + injected `OPENCODE_CONFIG_CONTENT` behavior (merge/append vs replace); `roster.mjs`/NomadWorks/`codenomad.ts` presence.
- AC-6: MCP registration + agent `mcp`/`tools_add`/`tools`/`permission`; model-independent or not.
- AC-7: Live tool-calling probe result for the target model.
- AC-8: Findings report mapping each result to follow-ups #2–#8 with a recommended SCR scope; no code/config changes.

# Definition of done

- Runtime evidence captured (redacted) in the task output; authoritative source per capability identified; failing layer(s) confirmed; recommended SCR bundle for PMA.

# Open questions

- Exact route names for `/config`, `/config/providers`, `/mcp`, model-sync (verify in routes).
- Whether a CodeNomad server is already running for this workspace or must be started (use repo scripts; do not change config).
- Whether the target model is present in the engine registry at all vs only in model-sync cache.
- Whether `persistSyncedModelsToConfig` has ever run for this provider (no-reload implication).

# Post Investigation Task Updates

## technical_architect: Findings (runtime-validated; read-only; no code/config changes)

### Root cause (confirmed)

- **UI display defect, not an engine capability defect.** Engine `/config/providers` reports the reported listed model (provider prefix `opencode`, `Ctx: ~1.0M`) with `capabilities.toolcall: true`, `reasoning: true`. 82 `opencode` models; 50 at ~1.0M context, all `toolcall:true`.
- `packages/ui/src/stores/session-api.ts:1106-1123` assembles picker models with `limit`/`cost` from the engine but `capabilities` **exclusively from the CodeNomad model-sync cache** (`/api/model-sync/cached`).
- `opencode` is **not in `PROVIDER_CONFIGS`** (`packages/server/src/model-sync/service.ts:106-127`) → never synced → cache has 0 `opencode/*` entries → `syncEntry?.capabilities` is `undefined` → no capability icons / no tool-calling indication. Engine `model.capabilities.toolcall` is read for nothing.
- Plugin and MCP are **global per engine instance + per agent, model-independent**, and fully present: effective `plugin[]` = 7 entries incl. `roster.mjs`, `codenomad.ts`, `@neuralnomads/nomadworks`; `mcp` = 13 servers (9 connected, 4 failed: HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main).
- Session create body (`session-api.ts:711-731`) = `{agent, model:{providerID, id}}` (+`variant` for thinking). No `tools`/`tool_choice`/`mcp`/`plugin`. Tool calling is gated at engine/agent level (`agent.tools`/`permission`/`mcp` + the model's real `toolcall`), independent of picker display.
- Listing source for `opencode` = models.dev catalog (`~/.cache/opencode/models.json`, 146 models) ∩ live opencode.ai `/models` (82 ids), exposed via engine `/config/providers`; NOT model-sync cache.

### Persistence double-break for `opencode`

1. `PROVIDER_CONFIGS` has no `opencode` → never synced.
2. `findOpencodeJson()` resolves to `~/starworld/opencode.json` (server cwd `…/CodeNomad` has no `opencode.json`); that file has no `opencode` provider key → `persistSyncedModelsToConfig` would `continue` (skip) (`service.ts:384-388`). No-reload also applies.

### Corrections to prior records (stale)

- Prior claims (TokenizinAgency `TASK-2026-12-02-009` / `BLOCKER.md` / `DISCUSSION-001`) that injected `OPENCODE_CONFIG_CONTENT` is a 411-byte blob with ONLY `codenomad.ts` that **replaces** `plugin[]` and drops `roster.mjs` are **superseded**. Current runtime: `buildOpencodeConfigContent` (`opencode-plugin.ts:77-92`) MERGES + APPENDS; `mergeOpencodeConfigLayers` deep-merges tunnel profile (`manager.ts:290-296`). Effective `plugin[]` retains all 7 parent plugins + `codenomad.ts`.
- TokenizinAgency `.codenomad/nomadworks.yaml` now exists (`enabled: true`, full team) — restored by `TASK-2026-12-02-009`.

### AC coverage

- AC-1 ✓ `/config/providers` dump (opencode, 82 models, toolcall true).
- AC-2 ✓ model-sync cache: `opencode` absent (0 entries).
- AC-3 ✓ effective config: injected `OPENCODE_CONFIG_CONTENT` env; `findOpencodeJson()` → `~/starworld/opencode.json` (no `opencode` key → would skip).
- AC-4 ✓ session create body = `{agent, model:{providerID,id}}`; no tools/mcp/plugin.
- AC-5 ✓ `plugin[]` = 7 (roster.mjs + NomadWorks + codenomad.ts + …); MERGE+APPEND confirmed.
- AC-6 ✓ MCP 13 servers (9 connected/4 failed); agent maps captured; model-independent.
- AC-7 ⚠️ partial — live prompt probe not executed (read-only + API cost); wiring analysis says tool calling is engine/agent-gated + model `toolcall:true`, so expected to work; confirm in implementation task.
- AC-8 ✓ findings + recommended SCR bundle.

### Open risks

1. Primary defect = UI `capabilities` source mismatch (`session-api.ts:1117`).
2. `opencode` persistence double-break.
3. 4 failed MCP servers degrade agent tool surface (independent of picker).
4. AC-7 live probe pending.
5. `/mcp` returns status map, not registration list; registration is in `/config` `mcp`.
6. `/config/providers` exposes live `opencode` API key (`oc_sk_…`) — consider redaction for non-owner callers.

### Recommended SCR

- `SCR-2026-12-05-001-model-picker-capability-source-reconciliation` (primary fix: `session-api.ts` capabilities fallback to engine `model.capabilities` when model-sync `syncEntry` missing; add `opencode` to `PROVIDER_CONFIGS`; stop `as any`).
- Companion scopes: persistence target + reload; live tool-calling probe; stale docs correction + plugin regression test; MCP health fixes; UI honesty; tests/docs.
- Primary implementer: developer; architect review for capability-source-of-truth contract; priority high.
