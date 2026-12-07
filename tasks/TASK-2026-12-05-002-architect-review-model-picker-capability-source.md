---
id: TASK-2026-12-05-002
title: Architect review — model picker capability source reconciliation (SCR-2026-12-05-001)
complexity: standard
track: spec
slice: docs
status: done
assignee: technical_architect
scr: SCR-2026-12-05-001
origin: TASK-2026-12-05-001 (runtime validation)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-001-model-picker-capability-source-reconciliation.md` (approved).
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-001-runtime-validate-model-picker-capability-wiring.md` (runtime evidence).
3. `/Users/alexshapiro/starworld/TokenizinAgency/tasks/todo/TASK-2026-12-04-006-investigate-model-picker-capability-plugin-mcp-tool-calling.md` (origin findings).
4. Current source:
   - `packages/ui/src/stores/session-api.ts` (esp. 1081, 1106-1123, 711-731)
   - `packages/server/src/model-sync/service.ts` (106-127 PROVIDER_CONFIGS, 239-252 findOpencodeJson, 344-434 persist)
   - `packages/server/src/model-sync/providers/catalog.ts`
   - `packages/server/src/opencode-plugin.ts` (66-100)
   - `packages/server/src/workspaces/manager.ts` (290-320, 582-593)
   - `packages/server/src/server/routes/*` for `/config`, `/config/providers`, `/mcp`, `/api/model-sync/*`
5. `/Users/alexshapiro/starworld/CodeNomad/codemap.yml`.

# Scope

SPEC/DESIGN ONLY. No code changes, no commits. Produce:
1. Architect design note defining the **capability-source-of-truth contract**: engine `/config/providers` `model.capabilities` is primary; model-sync cache is additive (status/availability/last-tested/error-details); missing cache MUST NOT erase engine capabilities; `unknown` vs `false` semantics.
2. Answer SCR §7 open questions (sync-exempt vs add `opencode` to PROVIDER_CONFIGS; persistence target + reload; `/config/providers` key redaction policy; whether to show agent-level plugin/MCP banner).
3. Impact map + slice-based decomposition for implementation (foundation/core/logic/ui/qa/docs) with explicit task boundaries and acceptance criteria traceability to SCR AC-1..AC-12.
4. Identify risks: type strictness (no `as any`), redaction at non-owner caller boundary, persistence target vs engine-read config, reload mechanism, test surfaces (unit/integration), live tool-calling probe (AC-11) plan.
5. Recommend whether to implement as one task or multiple; primary implementer; QA scope.

# Acceptance criteria

- AC-1: Design note exists with the capability-source-of-truth contract.
- AC-2: SCR §7 open questions answered with a recommendation + rationale.
- AC-3: Impact map + decomposition produced with slice boundaries and AC traceability.
- AC-4: Risks + test plan enumerated.
- AC-5: No code changes; output is text/design only.

# Definition of done

- Design note + decomposition handed to PMA; PMA creates implementation task(s).

# Post Task Updates

## technical_architect: Post Implementation Expectations

- (to be filled by assignee)
