# TECH_NOTES — Model picker capability source reconciliation

**SCR:** `SCR-2026-12-05-001` (Approved 2026-12-05)
**Task:** `TASK-2026-12-05-002` (architect review, spec/design only)
**Origin evidence:** `TASK-2026-12-05-001` (runtime validation, read-only)
**Status:** Architect design note — contract + decomposition for PMA. No code changes.

All file:line references below were verified against current source on 2026-12-05.

---

## 1. Capability-source-of-truth contract

### 1.1 Authority ranking

For every model row shown in the picker, capability data is resolved from two
sources in this strict order:

| Rank | Source | Route / symbol | What it owns |
|------|--------|----------------|--------------|
| **Primary** | OpenCode engine `/config/providers` | `rootClient.config.providers()` → `provider.models[id].capabilities` (`session-api.ts:1081,1106-1115`) | `toolcall`, `reasoning`, `attachment`, modalities, `limit.context/output`, `cost`. Authoritative for **every** listed model regardless of provider `source`. |
| **Additive** | CodeNomad model-sync cache | `/api/model-sync/cached` → `syncModelMap[provider/model]` (`session-api.ts:1093-1100`) | `status`, `errorDetails`, `lastTested`, `availability` (gating), and capability **refinement** only when it has a positive entry. |

The engine is primary because it is the only source that covers
`source:"api"` live-probed providers (e.g. `opencode`) that model-sync never
touches. The cache is additive because it carries health/availability state the
engine does not.

### 1.2 Merge rule (normative)

For each capability flag `f ∈ {tools, image, video, reasoning, audio, cloud}`:

```
merged.f =
  engine.f                                   // engine primary — always used when present
  ?? cache.f                                 // additive refinement when engine silent
  ?? undefined                               // genuinely unknown (neither source spoke)
```

Concretely in `session-api.ts:1106-1123`:

1. Read `engineCaps = model.capabilities` from the engine provider record
   (currently discarded).
2. Read `cacheCaps = syncEntry?.capabilities` (currently the sole source).
3. Produce `capabilities = mergeCapabilities(engineCaps, cacheCaps)` where the
   helper prefers engine, falls back to cache, and leaves a flag `undefined`
   only when **both** are silent.

**Invariants (must hold after the fix):**

- **I-1 — Engine is never overridden by cache absence.** A missing `syncEntry`
  MUST NOT erase engine capabilities. Today `syncEntry?.capabilities as any`
  (`session-api.ts:1117`) resolves to `undefined` and silently zeroes the row.
  This is the primary defect.
- **I-2 — No silent downgrade.** A `toolcall:true` engine model MUST NOT lose
  tool-calling indication unless the cache carries an **explicit availability
  block** (`blocking(availability) === true`). Cache `status:"error"` alone
  affects the status badge, not the capability flag.
- **I-3 — `unknown` vs `false`.** `false` = engine **or** cache explicitly said
  the capability is unsupported. `unknown` = neither source provided the flag.
  These MUST be distinguishable in both the `Model` object and the rendered row.
- **I-4 — Cache may refine, never contradict.** When the cache has a positive
  entry, it may fill a flag the engine left unset (e.g. `cloud:true` for a
  hosted API the engine did not annotate). It MUST NOT flip an engine `true` to
  `false`.
- **I-5 — Strict typing.** No `as any` / `"unknown" as ModelCapabilities`. The
  merge helper returns `ModelCapabilities | undefined`; the `Model.capabilities`
  field (`session.ts:204`) stays `ModelCapabilities | undefined`. The `undefined`
  state **is** the `unknown` sentinel (see §1.3).

### 1.3 `unknown` vs `false` representation

`ModelCapabilities` (`session.ts:148-155`) is `{tools,image,video,reasoning,audio,cloud: boolean}`.
There is no per-flag `unknown` literal today. Rather than widen every field to
`boolean | undefined` (cascading type churn across the picker, status table, and
persistence), adopt this contract:

- **`Model.capabilities === undefined`** → the row is `unknown` for **all**
  flags (neither engine nor cache spoke). Render: muted "capability data
  unavailable" state, no green/red icons.
- **`Model.capabilities.tools === false`** → explicitly not supported. Render:
  distinct "not supported" treatment (e.g. greyed slashed icon), different from
  the muted-unknown state.

This keeps `ModelCapabilities` all-boolean, satisfies AC-3 (distinct display),
and avoids a type-system explosion. The merge helper enforces it: it returns
`undefined` only when both sources are silent on **every** flag; if any source
set any flag, it returns a full object with the missing flags defaulted to
`false` (now an explicit `false`, i.e. "not known to be supported", which is
semantically distinct from the whole-row `undefined`).

> Open question for PMA/BA: whether "not known to be supported" (`false` by
> default-merge) should render identically to "explicitly unsupported"
> (`false` from an explicit engine/cache value). If the product wants a third
> visual tier, the merge helper must track per-flag provenance. **Architect
> recommendation:** two tiers only (`unknown` row vs `false` flag) — three
> tiers is YAGNI for a picker icon and adds provenance plumbing. (See §2.4.)

---

## 2. SCR §7 open questions — recommendation + rationale

### Q1 — Is model-sync cache the right place for `opencode` status/availability, or should `source:"api"` providers be sync-exempt and rely solely on engine capabilities?

**Recommendation: Hybrid — add `opencode` to `PROVIDER_CONFIGS`, but make the
picker resilient to its absence anyway.**

Rationale:
- Adding `opencode` to `PROVIDER_CONFIGS` (`service.ts:106-127`) lets model-sync
  cache status/availability/last-tested for `opencode` models, giving the Model
  Status table parity with other hosted providers. The sync provider impl is
  cheap: `opencode` exposes an OpenAI-compatible `/models` endpoint, so the
  existing `probeOpenAICompatibleModels` (`catalog.ts:145-185`) + catalog
  transform pattern applies.
- BUT the picker MUST NOT depend on the cache for capabilities (I-1). Even with
  `opencode` synced, the engine remains the primary capability source. This
  makes the fix robust to any future sync-exempt `source:"api"` provider and
  fixes the defect for all of them in one stroke.
- "Sync-exempt + engine-only" alone would leave the Model Status table empty for
  `opencode`, which is a regression versus other providers and loses
  availability gating. So both: add to sync, and make picker engine-primary.

**AC link:** AC-1, AC-2, AC-4.

### Q2 — Should `persistSyncedModelsToConfig` create/extend provider entries in a workspace-local config, or is persistence out of scope for `source:"api"` providers?

**Recommendation: Fix the persistence path but scope it conservatively; do NOT
auto-create provider entries. Persistence writes to the effective workspace
config and reloads the engine.**

Rationale:
- `findOpencodeJson()` (`service.ts:239-252`) searches `process.cwd()`,
  `~/starworld`, and `MODULE_DIR/../../../..`. For a CodeNomad workspace the
  engine reads the injected `OPENCODE_CONFIG_CONTENT` env
  (`manager.ts:290-312`), **not** `~/starworld/opencode.json`. Writing to the
  latter is invisible to the running engine — this is the persistence
  double-break.
- The fix has two parts:
  1. **Target:** `persistSyncedModelsToConfig` must write to the config the
     running engine actually reads. For workspace sessions that is the
     `OPENCODE_CONFIG_CONTENT` layer (owned by `buildOpencodeConfigContent`,
     `opencode-plugin.ts:77-92`). The cleanest approach is a workspace-local
     `opencode.json` under the workspace root that the engine also loads, and
     `findOpencodeJson()` prefers `process.cwd()` (it already lists it first —
     good) **only when** a workspace-local file exists. Auto-creating a provider
     entry that the user did not configure risks injecting a half-specified
     provider (missing `apiKey`/`baseUrl`) into the engine. Keep the existing
     skip rule (`service.ts:386-388`) **but** relax it to: skip only when the
     provider is absent **and** has no `apiKey` resolvable from env/config.
     When a key exists, create the provider entry with that key and the synced
     models.
  2. **Reload:** after a successful persist, trigger an engine config reload.
     OpenCode does not hot-reload `opencode.json`; the reliable lever is the
     existing workspace restart path (`manager.ts` launch). Expose a
     `POST /api/model-sync/persist-and-reload` that persists then calls the
     workspace manager to restart the engine for the affected workspace(s).
     Persist-without-reload is a footgun and should be removed from the UI
     surface (keep the pure persist as a server-internal test seam).
- If PMA wants to defer persistence entirely (YAGNI for this SCR), the
  acceptable fallback is: **disable the persist UI action** for
  `source:"api"` providers and document that capability/availability for them is
  engine-sourced and non-persisted. This still satisfies AC-6 by making the
  no-op explicit rather than silently broken. **Architect lean:** do the fix
  (target + reload); the double-break is a real defect, not a feature gap.

**AC link:** AC-6.

### Q3 — What is the exact redaction policy for `/config/providers` `key` (owner vs non-owner)?

**Recommendation: Redact `key` (and any secret-shaped field) for non-owner
callers; owners get the raw value. Gate with the existing `isOwnerIdentity`.**

Rationale:
- The engine `/config/providers` response includes the live `opencode` API key
  (`oc_sk_…`). The UI `rootClient.config.providers()` (SDK) talks to the engine
  sidecar directly on `127.0.0.1:port`, so the key reaches the browser today.
- CodeNomad already has an owner distinction: `isOwnerIdentity(payload)`
  (`auth/owner-allowlist.ts:24-30`) returns `true` when
  `CODENOMAD_OWNER_EMAILS` is unset (legacy/single-owner) or the caller's email
  is in the list.
- The engine route is not proxied through CodeNomad today. Two viable
  redaction points:
  1. **Introduce a CodeNomad-wrapped endpoint** `GET /api/local-engine/providers`
     that fetches engine `/config/providers` server-side, redacts `key`/
     `apiKey`/`authorization` fields (and any field matching a secret regex)
     when `isOwnerIdentity(request.auth) === false`, and returns the cleaned
     payload. Change the UI `fetchProviders` path to call this instead of the
     raw SDK route. This matches the existing `/api/local-engine/*` and
     `/api/model-sync/*` patterns and keeps the raw engine route untouched
     (owner tooling still hits it).
  2. Patch the OpenCode engine to redact — **out of scope** (engine is an
     external dependency; SCR non-goal).
- **Policy specifics:**
  - Fields redacted for non-owners: `provider.key`, `provider.apiKey`,
    `provider.authorization`, `provider.options.headers.Authorization`, and any
    header value matching `/^(Bearer |Basic |oc_sk_|sk-|xai-|…)/`. Replace with
    the literal `"[redacted]"`. Preserve key **presence** (boolean `hasKey: true`)
    so the UI can still show "configured".
  - Owners: raw value, unchanged.
  - The wrapped endpoint MUST also redact in any error/echo paths.

**AC link:** AC-8.

### Q4 — Should the picker show a separate "plugin/MCP available for this agent" banner independent of model choice?

**Recommendation: Yes — a single agent/workspace-scoped banner, not per-model.**

Rationale:
- Plugins (7, incl. `roster.mjs`, `codenomad.ts`, NomadWorks) and MCP (13
  servers) are **global per engine instance + per agent**, model-independent
  (runtime evidence AC-5/AC-6). The picker currently implies nothing about them
  per row, which is correct; the gap is the user has **no** visibility anywhere
  in the picker that they exist.
- Add one banner above the model list, scoped to the **selected agent + current
  workspace**: "Agent *X* has *N* plugins and *M/total* MCP servers connected."
  Clicking expands the lists. This is honest (not per-model), actionable (shows
  the 4 failed MCP servers), and cheap (data already in `/config` + `/mcp`).
- Keep it out of the `Model` object (AC-7): the banner reads agent/workspace
  state, not model state.

**AC link:** AC-7.

---

## 3. Impact map + slice-based decomposition

### 3.1 Impact surface (directories / files / codemaps)

| Area | File:line | Change kind | Codemap |
|------|-----------|-------------|---------|
| UI store | `packages/ui/src/stores/session-api.ts:1106-1123` | Capability merge (engine-primary) | root + `packages/ui` (none exists → create?) |
| UI types | `packages/ui/src/types/session.ts:148-155,204` | Doc `unknown`/`undefined` contract; no shape change | — |
| UI lib | `packages/ui/src/lib/model-sync/availability.ts` (+ new `capabilities.ts`) | `mergeCapabilities(engine, cache)` helper | — |
| UI components | picker row rendering | `unknown` vs `false` rendering; agent banner | — |
| Server sync | `packages/server/src/model-sync/service.ts:106-127` | Add `opencode` to `PROVIDER_CONFIGS` | root codemap `internals` already lists `service.ts` |
| Server sync | `service.ts:239-252,344-459` | `findOpencodeJson` target + persist skip rule + reload trigger | — |
| Server sync | `service.ts` (new `opencode` provider impl) | `probeOpenAICompatibleModels` + catalog transform | new file under `packages/server/src/model-sync/providers/opencode.ts` |
| Server routes | `packages/server/src/server/routes/local-engine.ts` | New `GET /api/local-engine/providers` (redacting wrapper) | — |
| Server routes | `model-sync/routes.ts:160-168` | `persist-and-reload` variant | — |
| Server auth | `packages/server/src/auth/owner-allowlist.ts` | Reuse `isOwnerIdentity` (no change) | — |
| Server plugin | `packages/server/src/opencode-plugin.ts:77-92` | No change (merge+append already correct); regression test | — |
| Docs | this file + stale TokenizinAgency records | Create / annotate | root codemap |
| Codemap | `codemap.yml` | Add new provider file + wrapped route to `internals` | root |

### 3.2 Slice decomposition with AC traceability

| Slice | Task | Boundary | ACs |
|-------|------|----------|-----|
| **foundation** | T1: Add `mergeCapabilities(engine, cache)` pure helper + strict types | `packages/ui/src/lib/model-sync/capabilities.ts` (new); unit tests. No UI wiring yet. | AC-2, AC-5 |
| **core** | T2: Add `opencode` provider to model-sync (`PROVIDER_CONFIGS` + `providers/opencode.ts` using `probeOpenAICompatibleModels` + catalog transform) | `service.ts:106-127`, new provider file. Cache populates; no UI change. | AC-4 |
| **logic** | T3: Wire engine-primary capability merge into `fetchProviders` | `session-api.ts:1106-1123` replace `syncEntry?.capabilities as any` with `mergeCapabilities(model.capabilities, syncEntry?.capabilities)`. Remove `as any`. | AC-1, AC-2, AC-5 |
| **logic** | T4: Persistence target + reload | `findOpencodeJson` workspace-local preference; relax skip rule with key-presence guard; add `persist-and-reload` route calling workspace manager restart. | AC-6 |
| **logic** | T5: `/api/local-engine/providers` redacting wrapper | New route in `local-engine.ts`; `isOwnerIdentity` gate; redact secret fields. Change UI `fetchProviders` to call it. | AC-8 |
| **ui** | T6: Picker `unknown` vs `false` rendering + agent/plugin/MCP banner | Picker row component: muted-unknown vs explicit-false treatment; banner component reading agent+workspace plugin/MCP state. | AC-3, AC-7 |
| **qa** | T7: Test suite | Unit: `mergeCapabilities`, `persistSyncedModelsToConfig` skip+target, `catalogCapabilities`, redaction wrapper. Integration: picker→engine `prompt_async`→MCP tool exec for a `toolcall:true` model. | AC-10, AC-11 |
| **docs** | T8: Docs closure | Annotate stale TokenizinAgency `TASK-2026-12-02-009` / `BLOCKER.md` / `DISCUSSION-001`; plugin regression test; update root codemap `internals`. | AC-9, AC-12 |

### 3.3 Task graph (dependencies)

```
T1 (foundation) ─┬─► T3 (logic/merge)
                 └─► T7 (qa unit: merge)
T2 (core) ────────► T3, T7 (qa integration)
T3 ───────────────► T6 (ui rendering)
T4 (logic/persist) ► T7 (qa unit: persist)
T5 (logic/redact) ─► T7 (qa unit: redact) , T6 (UI calls wrapper)
T6 ───────────────► T7 (qa integration)
T8 (docs) ────────► close
```

T1 + T2 are parallelizable (no shared files). T3 depends on T1. T4, T5 are
independent of T3 and parallelizable with it. T6 depends on T3 + T5. T7 spans
the whole bundle. T8 closes.

---

## 4. Risks + test plan

### 4.1 Risks

| # | Risk | Mitigation |
|---|------|------------|
| R1 | **Type strictness escape hatch.** Developers may reintroduce `as any` under time pressure. | T1 ships the typed helper first; T3 is a mechanical replacement. Add an ESLint `no-explicit-any` gate (if not already on) scoped to `session-api.ts` capability lines. Code review checkpoint at T3. |
| R2 | **Redaction at the wrong boundary.** The raw engine `/config/providers` remains key-exposing if any caller bypasses the wrapper. | T5 must change the **UI** call site, not just add the wrapper. Add a test asserting the wrapper redacts; document that direct engine access is owner-only. |
| R3 | **Persistence target drift.** `findOpencodeJson` may resolve to `~/starworld/opencode.json` for a non-workspace cwd, silently no-op'ing again. | T4 adds a test asserting the resolved path is workspace-local when a workspace root is active; `findOpencodeJson` must prefer `process.cwd()/opencode.json` only when it exists, else fall back to the injected config layer. |
| R4 | **Reload mechanism side-effects.** Restarting the engine drops in-flight sessions. | `persist-and-reload` must refuse when active sessions exist for the workspace, or queue the restart. Surface the constraint in the UI. |
| R5 | **`opencode` sync cost / rate limits.** Live-probing `opencode.ai/models` on every sync may throttle. | Reuse the catalog-first pattern (`catalog.ts`): models.dev catalog is the list; live `/models` is only an availability probe with timeout (`probeOpenAICompatibleModels`, 10s default). Respect existing sync TTL. |
| R6 | **Three-tier capability rendering complexity.** If BA wants per-flag provenance, T1/T6 grow. | Architect rec: two tiers only (§1.3). Confirm with BA before T6. |
| R7 | **MCP/plugin banner staleness.** Banner reads `/config` + `/mcp` which are engine-side; failed servers may flap. | Banner is informational only; refresh on provider fetch, not on a tight poll. Link to the MCP health SCR (`SCR-2026-12-05-002`, separate). |
| R8 | **Stale doc correction accuracy.** Annotating TokenizinAgency records must reflect current `buildOpencodeConfigContent` merge+append behavior (`opencode-plugin.ts:77-92`, verified). | T8 regression test asserts effective `plugin[]` contains all parent plugins + `codenomad.ts`. |

### 4.2 Test plan

**Unit tests (T7):**

1. `mergeCapabilities`:
   - engine-only → engine caps, cache missing → engine caps preserved (I-1).
   - cache-only (engine silent) → cache caps.
   - both present, engine `toolcall:true`, cache `toolcall:false` → `true` (I-4, no downgrade).
   - both silent → `undefined` (I-3 unknown).
   - engine `toolcall:false` explicit → `false` (distinct from undefined).
2. `persistSyncedModelsToConfig`:
   - provider absent from config **and** no resolvable key → skip (preserved).
   - provider absent **with** env key → create entry, persist models (T4).
   - `findOpencodeJson` workspace-local preference (T4 target test).
   - parser-gate rejection path still writes availability sidecar (existing
     behavior, `service.ts:440-448`) — regression guard.
3. `catalogCapabilities`: known catalog entry → expected flags (existing,
   extend for `opencode`).
4. Redaction wrapper (`/api/local-engine/providers`):
   - owner caller → key present.
   - non-owner caller → `key === "[redacted]"`, `hasKey === true`.
   - secret-shaped headers redacted.
5. Plugin regression: effective `plugin[]` from `buildOpencodeConfigContent`
   contains parent plugins + `codenomad.ts` (AC-9).

**Integration tests (T7):**

6. Picker → engine `prompt_async` → MCP tool execution for a `toolcall:true`
   `opencode` model: assert a tool call part is emitted. (Covers AC-10
   integration + AC-11.)
7. `GET /api/local-engine/providers` end-to-end: owner vs non-owner response
   shape.

**Live tool-calling probe (AC-11):**

- **When:** T7 evidence (implementation task), not this design task.
- **How:** With a CodeNomad workspace running and a permissive agent (e.g.
  `opencoder` with `tools`/`permission` open), send a prompt to the reported
  listed model (`opencode`, `Ctx: ~1.0M`) that requires a read/grep tool.
  Assert the engine emits a tool-call part and returns a tool result.
- **Cost guard:** single prompt, minimal tokens. Redact any key/secret in the
  captured payload. Refer to the model in evidence as "reported listed model
  (provider prefix `opencode`, `Ctx: ~1.0M`)", not by exact id, per the
  runtime-validation task's redaction convention.
- **Pass criteria:** at least one tool-call part executed by the engine for the
  target model with the permissive agent. Failure is a blocker for AC-11 and
  must be root-caused before closure (it would imply an engine/agent gating
  issue, which is a non-goal of this SCR and would split out).

---

## 5. Task structure recommendation

### 5.1 One task vs multiple

**Recommendation: One `standard + implementation` parent task, decomposed into
the 8 slice subtasks above, executed as a small ordered batch (not a full
workflow_runner orchestration).**

Rationale:
- The slices share a single coherent contract (§1) and a single SCR. Splitting
  into unrelated tasks risks contract drift between T1's helper and T3's wiring.
- T1+T2 are parallel; T3 depends on T1; T4/T5 parallel with T3; T6 depends on
  T3+T5; T7 spans all; T8 closes. This is a small DAG, not a multi-team
  workflow. A `standard` task with slice-by-slice commits (one AC-traced commit
  per slice) is the right weight.
- If PMA prefers finer granularity, the cleanest split point is **T1+T2+T3
  (capability fix) as one task** and **T4+T5 (persistence + redaction) as a
  second task**, with T6+T7+T8 shared. But the single-task form is preferred
  because T6's UI rendering depends on both T3 and T5, and splitting forces a
  cross-task handoff for the UI.

### 5.2 Primary implementer

**`developer`** for T1–T6, T8. The capability merge (T1/T3) is the core fix and
needs careful typing; the developer owns it. `tech_lead` reviews T3 (type
strictness), T4 (reload safety), T5 (redaction boundary) per the authority
matrix.

### 5.3 QA scope

**`qa_engineer`** executes T7 (the test suite produced by the developer) and the
live tool-calling probe (AC-11), producing the evidence packet. QA does **not**
own test authorship (developer writes tests per project convention) but owns
execution + evidence + the 100%-pass assertion. Live probe may be deferred to
QA's evidence window if API cost is a concern, but it is mandatory for closure
of AC-11.

### 5.4 Complexity / routing

- Parent task: `complexity: standard`, `track: implementation`, `slice:
  foundation` (dominant surface is the capability contract + types; logic/ui
  slices follow).
- Pre-sync specialists: `business_analyst` (confirm §1.3 two-tier rendering +
  Q4 banner copy), `technical_architect` (this note — done), `tech_lead`
  (review gates at T3/T4/T5). `ui_ux_designer` added for T6 (unknown-vs-false
  visual treatment + banner).

---

## 6. Open items for PMA

1. **Confirm two-tier capability rendering** (§1.3) with BA before T6. If three
   tiers are wanted, T1 + T6 grow (per-flag provenance).
2. **Confirm persistence scope** (§2 Q2): full fix (target + reload) vs
   deferred (disable persist UI for `source:"api"`). Architect leans full fix.
3. **Confirm redaction wrapper endpoint name** (`/api/local-engine/providers`
   vs `/api/config/providers`) — purely a routing choice; both fit existing
   patterns.
4. **AC-11 live probe budget** — approve a single paid prompt for QA evidence,
   or defer to a free-tier model with `toolcall:true`.

---

## 7. Verification trail (source lines re-checked 2026-12-05)

- `opencode` absent from `PROVIDER_CONFIGS` — `packages/server/src/model-sync/service.ts:106-127`.
- Picker capabilities from cache only, `as any` — `packages/ui/src/stores/session-api.ts:1117`.
- Engine `model.capabilities` read but unused for capabilities — `session-api.ts:1106-1115`.
- Session create body `{providerID, id}` — `session-api.ts:711-731`.
- `findOpencodeJson` search dirs — `service.ts:239-252`.
- `persistSyncedModelsToConfig` skip rule + no reload — `service.ts:384-459`.
- `ModelCapabilities` all-boolean, `Model.capabilities?: ModelCapabilities` — `packages/ui/src/types/session.ts:148-155,204`.
- `catalogCapabilities` strict mapping — `packages/server/src/model-sync/providers/catalog.ts:94-104`.
- `buildOpencodeConfigContent` merge+append — `packages/server/src/opencode-plugin.ts:77-92`.
- Owner distinction — `packages/server/src/auth/owner-allowlist.ts:24-30`.
- Engine routes polled by manager — `packages/server/src/workspaces/manager.ts:582-593`.
- Model-sync route bridge — `packages/server/src/server/routes/model-sync.ts:5-25`; persist handler `model-sync/routes.ts:160-168`.
