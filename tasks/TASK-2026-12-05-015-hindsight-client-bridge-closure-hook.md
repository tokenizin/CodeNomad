---
id: TASK-2026-12-05-015
title: Hindsight client + retain/recall closure hook in nomadworks-bridge
complexity: standard
track: implementation
slice: core
status: todo
assignee: developer
scr: SCR-2026-12-05-003
origin: SCR-2026-12-05-003 §7.2 (approved 2026-12-05)
created: 2026-12-05
depends_on: TASK-2026-12-05-014
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-003-wire-orchestrator-spawn-hindsight-bridge.md` (approved; §7.1 resolutions are binding).
2. `/Users/alexshapiro/starworld/CodeNomad/docs/core/orchestrator_dispatch_protocol.md` (§3 Hindsight contract).
3. `/Users/alexshapiro/starworld/CodeNomad/packages/server/src/server/routes/nomadworks-bridge.ts` (target file; closure path `collectEvidence`, terminal-status transitions).
4. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-014-wire-orchestrator-spawn-supervision-bridge.md` (depends on; read its Post Implementation updates before starting).
5. Hindsight API docs: `hindsight-docs` skill (`references/developer/api/`, `references/best-practices.md`) — retain/recall shapes, `document_id` upsert, tag conventions, `HINDSIGHT_API_*` env config.

# Scope

IMPLEMENTATION. Add a thin Hindsight client adapter and wire it into the bridge's dispatch + closure paths. Depends on TASK-2026-12-05-014 (spawn record fields must exist).

Deliverables:

1. **Client adapter.** New module `packages/server/src/server/routes/hindsight-client.ts` (thin adapter, isolated per AGENTS.md platform-integration rule): `retainTaskRecord(payload)`, `recallForDispatch(query, tags)`, configured via `HINDSIGHT_API_*` env vars. Absence of configuration disables the integration with a one-line boot warning — no crash, no silent no-op.
2. **Retain at closure.** On terminal-status transition (`completed`/`failed`/`cancelled`), build the retain payload from the task file + event-bus history (raw handover record, not pre-summarized — SCR §7.1 resolution 2) and retain with:
   - `bank_id: "codenomad-orchestration"` (§7.1 resolution 4)
   - `document_id: task_id` (upsert semantics — re-retain never duplicates)
   - `tags: ["task:<id>", "topic:<track>", "slice:<slice>", "team:nomadworks"]`
   - `context` describing the orchestration record; `timestamp = dispatched_at` when present.
3. **Secret redaction.** Redact API keys/tokens/credential material from the retain payload and recall query at construction time (mirror SCR-2026-12-05-002 AC-4 policy). Redaction is a pure function with unit tests.
4. **Recall before dispatch.** Before spawn/dispatch, recall with `query = intent`, `tags = ["topic:<track>"]`, `budget = "mid"`. Attach hits to the dispatch handover and persist them into the task file body under `## Dispatch Recall` (§7.1 resolution 5). Recall failure is non-blocking (log + continue).
5. **Graceful degradation.** When Hindsight is unreachable/disabled: closure still completes; retain is marked pending and retried in-process (3 attempts, exponential backoff — §7.1 resolution 3); the task status stream carries `hindsight_retain: pending|failed|confirmed`. No unhandled rejection, no crashed watcher.
6. **Tests.** Unit tests with a mock client: retain payload shape; same-`task_id` upsert (single document); redaction strips secrets; recall failure non-blocking; unreachable-API path yields `hindsight_retain: pending` and closure completes.

# Constraints

- Isolate Hindsight in the thin adapter; do not scatter fetch calls through the bridge.
- Never retain secrets; never log retain/recall payload contents at info level.
- Do not retain and recall in the same turn/request (Hindsight indexing constraint).
- Keep the bridge diff minimal: hook points only; payload construction lives in the adapter or a helper next to it.

# Acceptance criteria

- AC-3 (SCR): Terminal-status transition produces a retain with the §4 payload shape; same-`task_id` re-retain upserts (mock-client test).
- AC-4 (SCR): Pre-dispatch recall runs with track-scoped tags; results attached to dispatch handover + persisted under `## Dispatch Recall`; failure non-blocking.
- AC-5 (SCR): No secret material in retain payloads, recall queries, status fields, or logs (redaction unit test).
- AC-6 (SCR): Hindsight disabled/unreachable → closure completes; `hindsight_retain` state surfaced; no unhandled rejection.
- AC-7 (SCR): Update `docs/core/orchestrator_dispatch_protocol.md` §6 to reflect shipped behaviour; mark SCR-2026-12-05-003 `Implemented` in the atomic closure commit.

# Definition of done

- All new + existing bridge tests pass (100% pass rate policy).
- Evidence packet in `evidences/TASK-2026-12-05-015-hindsight-client-bridge-closure-hook/` (SUMMARY.md + logs/).
- Post Implementation Task Updates section filled.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- (to be filled by assignee)
