---
id: TASK-2026-12-05-016
title: Diagnose "ProviderModelNotFoundError: Model not found: claude-code-rust/qwen4-max:latest" on CodeNomad via Ollama
complexity: standard
track: investigation
slice: foundation
status: todo
assignee: general
origin: user-reported CodeNomad session error, 2026-12-05
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. This task file.
2. `/Users/alexshapiro/starworld/CodeNomad/LOCAL_LLM_ADAPTER_IMPLEMENTATION_NOTES.md` (local LLM discovery vs OpenCode config split).
3. `/Users/alexshapiro/starworld/CodeNomad/codemap.yml`.
4. `/Users/alexshapiro/starworld/CodeNomad/packages/ui/src/lib/local-engine.ts` — `RUST_PROVIDER_ID = "claude-code-rust"`, `catalogProvider()`, `historyToApiMessages()` (synthesizes `providerID: RUST_PROVIDER_ID` on saved messages), `taskSessionRecord()`.
5. `/Users/alexshapiro/starworld/CodeNomad/packages/server/src/local-engine/store.ts` (~line 187: stores `{ providerId: "claude-code-rust", modelId: input.model }`).
6. `/Users/alexshapiro/starworld/CodeNomad/packages/server/src/server/routes/local-engine.ts` (local engine run/catalog/session routes).
7. Effective OpenCode config: `/Users/alexshapiro/.config/opencode/opencode.json` (REALPATH, regular file — not a symlink; confirmed 2026-12-05) and repo `.opencode/opencode.jsonc`. Earlier triage confirmed neither contains a `claude-code-rust` provider nor a `qwen4` model entry.
8. `/Users/alexshapiro/starworld/.opencode/skills/sync-provider-models/SKILL.md` — provider/model triage rules (especially the Ollama split rule and "effective config is not the repo config").

# User-reported error (verbatim)

```
Session error
Error: ProviderModelNotFoundError: Model not found: claude-code-rust/qwen4-max:latest.
at SessionPrompt.getModel (/$bunfs/root/chunk-904er73a.js:1096:11490)
at SessionPrompt.run / SessionRunState.ensureRunning / SessionPrompt.loop / SessionPrompt.prompt
```

# Known triage facts (verify, do not assume)

- `ollama list` shows `qwen4-max:latest` and `qwen4:latest`, both pulled ~15h ago; the model exists on the local Ollama daemon.
- Effective OpenCode config provider keys: anthropic, google, mlx, mlx-deepseek, nous, nvidia, ollama, ollama-cloud, openai, opencode-go, openrouter, openrouter-fallback, ornith. **No `claude-code-rust`.** No `qwen4` entries anywhere in that config.
- `claude-code-rust` is CodeNomad's own provider id for the local Claude Code (Rust) engine, present in UI/server code and persisted state (`~/.config/codenomad/state.yaml`, `local-engine/sessions.json`, task JSONs, history JSONL).
- The stack trace is from OpenCode's `SessionPrompt`, not from the Rust engine's runner.

# Scope

INVESTIGATION ONLY. Read-only: no code, config, or persisted-state changes; no `ollama pull`; no service restarts; no `--apply`. Redact secrets from any evidence.

Determine:

1. **Exact failing runtime path.** Which CodeNomad flow hands the string `claude-code-rust/qwen4-max:latest` to OpenCode's `SessionPrompt.getModel()`? Trace both directions: (a) local-engine session/history/task records whose `model` field is shaped as `{providerId: RUST_PROVIDER_ID, modelId: ...}` and then loaded by the normal OpenCode session loader; (b) model picker selecting a Rust-engine model and starting/continuing an OpenCode session. Name the file/line where the provider prefix is set or consumed.
2. **Provider-resolution mismatch.** Why is there no `claude-code-rust` provider in OpenCode's effective config? Is the provider supposed to be (i) a local-engine-only UI construct that must never reach OpenCode, (ii) missing from the config and should be declared, or (iii) supposed to be translated to `ollama/` before crossing the boundary? Check how the local engine actually runs qwen4 (catalog `--catalog`, base URL, Ollama API) and what model id it passes to the Rust runner.
3. **Trigger and scope.** Is this qwen4-specific or would any Rust-engine model selected from the picker produce the same error? Check persisted state for the offending session (grep `qwen4-max` under `~/.config/codenomad/`), its engine marker, agent, and how it was created/resumed. Check whether the recent model-picker capability work (SCR-2026-12-05-001, TASK-2026-12-05-006/008) changed which provider ids the picker emits.
4. **Root cause classification.** One of: config gap (declare provider/model in effective config), code bug (provider-id leak across engine boundary), stale persisted session state, or model-sync/capability-status artifact. Support with concrete evidence.
5. **Fix recommendation.** Exact file(s)/line(s) to change, the minimal safe fix, validation steps (commands + expected output), and which follow-up task type (`implementation` vs config/chore) PMA should create. Do NOT apply the fix in this task.

# Acceptance criteria

- AC-1: Failing path identified with file/line evidence and an explanation of why the error surfaced through OpenCode's SessionPrompt.
- AC-2: Relationship between Ollama's `qwen4-max:latest`, the `claude-code-rust` UI provider id, and the OpenCode provider catalog is explained with evidence from both the effective config and CodeNomad code.
- AC-3: Trigger reproduced logically from persisted state or picker flow; statement on whether the bug is qwen4-specific or general to local-engine models.
- AC-4: Root cause classified + minimal fix recommendation with validation commands; no changes applied.
- AC-5: No secrets in report; no production/config changes made.

# Definition of done

Read-only diagnosis report handed to PMA with AC traceability; recommended follow-up task(s) identified but not started.

# Post Investigation Task Updates

## general: Post Investigation Report (read-only, no fix applied)

### Summary
Root cause classified as a **provider-id leak code bug at the local-engine → OpenCode boundary** (with stale UI/session state as the trigger), not a qwen4-specific model problem and not a missing-provider config gap. `claude-code-rust` is a CodeNomad-only picker/provider id (`packages/ui/src/lib/local-engine.ts:11`, `catalogProvider()` at `:281-307`); it is intentionally absent from every OpenCode config. When the local engine is toggled off but a session still holds a `claude-code-rust/*` model, CodeNomad sends `{providerID:"claude-code-rust", modelID:"qwen4-max:latest"}` to OpenCode's `session.promptAsync`, whose `SessionPrompt.getModel()` throws `ProviderModelNotFoundError`. Any Rust-engine model (qwen3.6, inkling-2-mini, muse-glimmer, qwen4, …) fails identically; qwen4-max only happened to be the last selected model.

### Work Performed (evidence inspected)
- Code (exact evidence): `local-engine.ts:11` (`RUST_PROVIDER_ID`), `:18-20` (`usesRecentModels`), `:232-255` (`historyToApiMessages`, providerID synthesized at `:248`), `:281-307` (`catalogProvider`, providerId at `:289/:295`), `:438-453` (`taskSessionRecord`, `:444`); `packages/server/src/local-engine/store.ts:31` and `:187`/`:333-335` (persist `{providerId:"claude-code-rust", modelId}`); `packages/server/src/server/routes/local-engine.ts:92`/`:132-142`/`:944-950`/`:970-977` (model shape accepted/persisted).
- Boundary call sites: `packages/ui/src/stores/session-actions.ts:342` (`useRust` decision), `:164-167` (Rust model → bare `--model` id), `:443-458` (local path), `:461-479` + `:488-497` (OpenCode `session.promptAsync` receives `{providerID, modelID}` — the direct source of the error string), `:544-545` (`session.command` sends `providerId/modelId`), `:817-847` (`updateSessionModel` persists selection); `packages/ui/src/stores/session-api.ts:392` (providers replaced with `catalogProvider`), `:421-425` (`defaultRustModel`), `:685-687` (createSession engine branch), `:703-730` (session.create body `{providerID, id}`), `:1070-1072`/`:1141-1148` (provider fetch/merge), `:1218`/`:1234` (history loader), `:1312-1346` (loader re-seeds `session.model` from `info.providerID/modelID`); `packages/ui/src/stores/session-models.ts:25-34`/`:36-91` (recents/default model, `usesRecentModels` guard at `:62`).
- Rust engine invocation: `packages/server/src/local-engine/rust-runner.ts:487-493` passes a **bare** model id via `--model`; `:606` calls `--catalog`; `catalog-enrich.ts:25-49` maps the catalog `baseUrl` to real providers (Ollama → `ollama`) but that mapping is not carried into `catalogProvider()` output (`local-engine.ts:292-305`), so no translation exists at the picker boundary.
- Configs: `~/.config/opencode/opencode.json` is a realpath regular file; provider keys contain no `claude-code-rust` and no `qwen4` (grep negative). Repo `.opencode/opencode.jsonc:28-201` declares only `ollama`/`nvidia`/etc. `~/.config/codenomad/config.yaml:371` has `useRustPlaygroundEngine: false` (so normal sessions use OpenCode), `:328` points the Rust roster at `/Users/alexshapiro/starworld/opencode.json`, whose `ollama` provider lists `qwen4-max:latest` at line 16504 (baseURL `http://127.0.0.1:11434/v1`). Correct OpenCode prefix would therefore be `ollama/qwen4-max:latest`. No config declares `claude-code-rust`, so declaring it would not route prompts to the Rust engine.
- Persisted state (read-only): `~/.config/codenomad/state.yaml:48-59` recents include `claude-code-rust/qwen4-max:latest` (most recent); `local-engine/sessions.json` has many `claude-code-rust` model records (no qwen4-max); `instances/users_alexshapiro_sunpooltech.json` messages 2–3 and `...starworld_codenomad.json` message 1 contain the verbatim error; OpenCode DB (read-only query) has session `ses_dba73f232ffeYCn4mO4toC6VcY` in `/Users/alexshapiro/sunpooltech` created 2026-12-05 17:32 with `{"providerID":"claude-code-rust","modelID":"qwen4:latest","variant":"on"}` and a user message at 17:52 carrying the same model — proving the UI created/prompted an **OpenCode** session with a Rust-engine provider id. Other OpenCode sessions persist `claude-code-rust/qwen3.6:latest`, `inkling-2-mini:latest`, `muse-glimmer:latest` (same defect class). `model-sync-cache.json` lists `qwen4-max:latest` under `ollama` (path `/ollama/data/models[31]`).
- SCR/Tasks: `TASK-2026-12-05-006` (commit `7b54f8fb0`) changed capability rendering/banner only; `TASK-2026-12-05-008` docs/codemap only; `22eebbcab` (T1-T3) and `90873a3bf` (T4-T5) changed capability merge and provider fetch route only. `git show` of both confirmed no change to emitted provider ids; `usesRecentModels`/`RUST_PROVIDER_ID` emission predates them. `codemap.yml` read in full. Hindsight memory tools returned connection-refused in this session, so no memory claims were used.

### Acceptance Criteria Coverage
- AC-1 — **Satisfied**: failing path is `session-actions.ts:461-479 → :488-497` (and secondary `:544-545`, `session-api.ts:703-730`), with OpenCode `SessionPrompt.getModel` resolving `providerID/modelID` and failing because no such provider exists.
- AC-2 — **Satisfied**: Ollama has `qwen4-max:latest`; Rust engine sends bare id via `--model` and its roster config lists it under `ollama`; `claude-code-rust` exists only in CodeNomad UI/server code and persisted state; effective/repo configs have no such provider.
- AC-3 — **Satisfied**: reproduced logically from state.yaml recents + persisted OpenCode session model; **not qwen4-specific** — general to any local-engine model selected while engine state and session state disagree.
- AC-4 — **Satisfied**: classification and minimal fix below with validation commands; no code/config/state changes applied (only this task-file update).
- AC-5 — **Satisfied**: no secrets/tokens reproduced in this report; no production/config/persisted-state changes; OpenCode DB and config.yaml were accessed read-only.

### Documentation Impact
None — investigation only. Only permitted edit is this task-file section; no docs/codemap changes.

### Open Risks
- Translating the prefix alone may next fail with `ollama/qwen4-max:latest` not found: the effective `~/.config/opencode/opencode.json` has no qwen4-max entry (it is present in `/Users/alexshapiro/starworld/opencode.json` and model-sync cache). A model-sync persist/config update may be needed in a separate task.
- Stale state can re-trigger: recents (`state.yaml:48-59`), agent preference, and `historyToApiMessages` → loader (`session-api.ts:1312-1346`) can re-seed a Rust provider id after the engine toggle changes.
- Multiple emit sites: fixing only `sendMessage` leaves `session.command` (`session-actions.ts:544-545`) and `session.create` (`session-api.ts:726-729`) vulnerable.
- Hindsight memory was unreachable; no historical decision was consulted.

### Recommended Next Step
PMA should create an **implementation** task (not config/chore): add a shared boundary helper in `packages/ui/src/lib/local-engine.ts` (e.g. `opencodeModelForSession(model, instanceProviders, catalog)` that maps `claude-code-rust/*` to `ollama/*` when present, otherwise drops to the engine default) and use it at `session-actions.ts:461-479`/`:544-545` and `session-api.ts:703-730`/`:817-847`; add unit tests for engine-on/off and stale-session cases. Optionally pair with a small **config/chore** task to sync `qwen4-max:latest` into the effective config if the mapped model is still rejected. Validation (no `--apply`, no restarts here):
`python3 -c "import json;d=json.load(open('/Users/alexshapiro/starworld/opencode.json'));print('claude-code-rust' in d['provider'], 'qwen4-max:latest' in d['provider']['ollama']['models'])"` → `False True`;
`ollama list | grep qwen4` → qwen4-max:latest present;
`npm run typecheck --workspace @codenomad/ui` + `npm run typecheck --workspace @neuralnomads/codenomad` → exit 0;
new unit tests green; manual probe: select a Rust-engine model, toggle engine off, resend → no `ProviderModelNotFoundError`, and new OpenCode sessions persist an `ollama/...` model instead of `claude-code-rust/...`.
