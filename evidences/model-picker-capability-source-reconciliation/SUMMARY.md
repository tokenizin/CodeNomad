# Evidence — Model picker capability source reconciliation (T1+T2+T3)

**Task:** TASK-2026-12-05-003
**SCR:** SCR-2026-12-05-001 (Approved)
**Design:** docs/features/model-picker/TECH_NOTES.md (§1.2 merge rule, I-1..I-5; §3.2 T1/T2/T3)
**Scope:** T1 (mergeCapabilities helper + strict types + unit tests), T2 (opencode model-sync provider), T3 (wire engine-primary merge into fetchProviders). T4–T8 deferred.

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

## Verification commands run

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

- T4 persistence target + reload; T5 redaction wrapper; T6 UI rendering + banner; T7 full QA suite + AC-11 live probe; T8 docs/codemap/stale annotation.
- `packages/ui/src/stores/session-models.ts` not edited (pre-existing working-tree change preserved).
- Pre-existing `("unknown" as unknown as ModelCapabilities)` cast at `service.ts:800` (server-side sync removal path) is out of the picker capability path and deferred to T7/T8.
