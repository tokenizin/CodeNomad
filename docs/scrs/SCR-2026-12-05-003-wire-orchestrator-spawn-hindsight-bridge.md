---
id: SCR-2026-12-05-003
title: "Wire orchestrator session spawn + Hindsight memory into the NomadWorks bridge"
status: Approved
date: 2026-12-05
author: product_manager
reviewer: product_owner (approved 2026-12-05); implementation tasks 014 (spawn/supervision) then 015 (Hindsight client), sequential in shared worktree
complexity: standard
track: spec
slice: foundation
origin: docs/core/orchestrator_dispatch_protocol.md (dispatch review, 2026-12-05)
related_scr: SCR-2026-12-05-002
protocol_ref: docs/core/orchestrator_dispatch_protocol.md §2.3, §3, §6
---

# SCR-2026-12-05-003 — Wire orchestrator spawn + Hindsight into the bridge

**Status: Draft.** Pending product-owner approval. This SCR proposes the two net-new capabilities identified as gaps in the dispatch review (`docs/core/orchestrator_dispatch_protocol.md` §1.3, §6): the bridge creates task *files* but never spawns an orchestrator session, and Hindsight memory is entirely unwired into the dispatch/closure loop.

## 1. Deliverables

- This SCR — truth anchor for orchestrator-spawn + Hindsight wiring.
- Implementation task(s) after approval: (a) spawn/supervision in `nomadworks-bridge.ts`, (b) Hindsight retain/recall client + closure hook.
- Unit tests for spawn-record writing and retain payload construction.
- Updated `docs/core/orchestrator_dispatch_protocol.md` §6 (deviations resolved) on implementation.

## 2. Problem and motivation

The as-built dispatch chain (`packages/server/src/server/routes/nomadworks-bridge.ts`) works end-to-end for *file-based* task lifecycle: `nomadworks_invoke` → `createTaskFile()` → `watchTask()` event bus → `collectEvidence()`. Two protocol requirements have no runtime support:

1. **No session spawn.** The dispatcher cannot record or supervise an independent orchestrator process. Protocol §2.3 requires `orchestrator_session_id`, `orchestrator_pid`, `dispatched_at` frontmatter written at spawn, and supervision via the event bus rather than polling. Today nothing writes those fields and no process lifecycle is owned by the bridge.
2. **No Hindsight integration.** Zero `hindsight` references exist in this repo. Protocol §3 mandates retain-at-closure (`document_id = task_id`, upsert semantics) and recall-before-dispatch, so future dispatches surface prior failures/decisions for the same track. Without this, orchestration knowledge dies with each session.

## 3. Goals and non-goals

**Goals**

1. Bridge can spawn (or attach to) an orchestrator process for a dispatched task and record the spawn in task frontmatter per protocol §2.3.
2. Bridge closure path (`collectEvidence` / terminal-status transition) retains the task's handover record to a Hindsight memory bank per protocol §3, with retain confirmation surfaced in the status stream.
3. Pre-dispatch recall hook returns prior memories for the same track/topic and attaches them to the dispatch handover.
4. Secrets are never retained or recalled into any payload (same policy as SCR-2026-12-05-002 AC-4).
5. Graceful degradation when Hindsight is unreachable: task closure still completes; retain is queued/retried and the miss is logged + surfaced, never silently dropped.

**Non-goals**

- Changing the canonical status vocabulary or lane semantics.
- Replacing the `ProgressEventBus` / `fs.watch` supervision model.
- Hindsight bank administration (bank creation policy, disposition tuning) — out of scope beyond the documented tag scheme.
- MCP server restoration (SCR-2026-12-05-002).

## 4. Exact product behaviour

- `nomadworks_invoke` (and `invokePmaNode`) accepts an optional spawn directive. When present, the bridge starts the orchestrator as a managed child process, writes `orchestrator_session_id` / `orchestrator_pid` / `dispatched_at` into the task frontmatter atomically with task creation, and supervises via the existing event bus.
- On terminal status (`completed`/`failed`/`cancelled`), the bridge builds the retain payload from the handover chain (raw, not pre-summarized) and calls Hindsight retain with `document_id = task_id`, `tags = ["task:<id>", "topic:<track>", "slice:<slice>", "team:nomadworks"]`, `context`, and `timestamp = dispatched_at`. Re-retain of the same `task_id` upserts (no duplicates).
- Before spawn, the bridge issues a recall (`query = intent`, `tags = ["topic:<track>"]`, `budget = "mid"`); hits are attached to the dispatch handover message. Recall failure is non-blocking.
- Retain content is secret-redacted at construction time (keys/tokens stripped before the retain call); redaction is unit-tested.
- When the Hindsight API is unreachable, closure proceeds: retain is marked `pending`, retried on a bounded schedule, and the task status stream carries a `hindsight_retain: pending|failed|confirmed` field so dispatchers are not blind.
- Environment configuration follows the `HINDSIGHT_API_*` convention; absence of configuration disables the integration with a one-line boot warning (no crash, no silent no-op).

## 5. Acceptance criteria

- **AC-1 — Spawn record.** Dispatched tasks carry `orchestrator_session_id`, `orchestrator_pid`, `dispatched_at` frontmatter, written atomically with task-file creation; a task without a spawn directive is unaffected (fields absent, not empty).
- **AC-2 — Supervision.** Orchestrator process exit is observed by the bridge and mapped to a canonical status transition (`completed`/`failed`) through the existing event bus; no polling loop is introduced.
- **AC-3 — Retain at closure.** Terminal-status transition produces a Hindsight retain with the §4 payload shape; same-`task_id` re-retain upserts (verified by test against a mock client).
- **AC-4 — Recall before dispatch.** Pre-spawn recall runs with track-scoped tags; results are attached to the dispatch handover; recall failure does not block dispatch.
- **AC-5 — No secret exposure.** No API key, token, or credential material appears in retain payloads, recall queries, status-stream fields, or logs (redaction unit test included).
- **AC-6 — Graceful degradation.** With Hindsight disabled/unreachable, task closure completes and `hindsight_retain` state (`pending`/`failed`/`confirmed`) is surfaced; no unhandled rejection or crashed watcher.
- **AC-7 — Documentation.** `docs/core/orchestrator_dispatch_protocol.md` §6 deviations for spawn and Hindsight are updated to reflect shipped behaviour; this SCR is marked `Implemented` in the atomic closure commit.

## 6. Open questions

1. Spawn mechanism: bridge-managed child process (`node:http`-free direct spawn) vs. delegating to the existing Agent-tool/session runtime — does the bridge own the process, or only record a session id spawned elsewhere?
2. Retain payload source: full handover chain reconstruction from task file + event bus history, or a new append-only handover log per task?
3. Retry policy for pending retains: bounded retries in-process, or durable queue (survives server restart)?
4. Bank naming: one bank per project area (`codenomad-orchestration`) as documented, or per-workspace banks?
5. Should recall results be persisted into the task file body (auditability) or kept transient in the handover message only?

## 7. Approval

- **Status:** Approved (2026-12-05) by product owner. Implementation decomposition below; tasks execute sequentially in the shared worktree per parallelism rules.
- **Out of scope:** MCP restoration (SCR-2026-12-05-002), model picker (SCR-2026-12-05-001), status-vocabulary changes.

### 7.1 Open-question resolutions (approved defaults)

1. **Spawn mechanism:** the bridge owns the process lifecycle for spawned orchestrators — a managed child process started by `nomadworks-bridge.ts` and recorded via spawn-record frontmatter. Delegating to an external Agent-tool/session runtime is out of scope for this SCR; the bridge may also *record* a session id spawned elsewhere (attach mode), but child-process spawn is the primary path.
2. **Retain payload source:** reconstruct from the task file + event-bus history at closure time; no new append-only handover log is introduced in this SCR.
3. **Retry policy:** bounded in-process retries (3 attempts, exponential backoff) for pending retains; a durable cross-restart queue is deferred.
4. **Bank naming:** one shared bank `codenomad-orchestration` with the documented tag scheme (`task:`, `topic:`, `slice:`, `team:nomadworks`).
5. **Recall persistence:** recall results are attached transiently to the dispatch handover message and persisted into the task file body under `## Dispatch Recall` for auditability.

### 7.2 Implementation tasks

| Task | Scope | ACs |
| :-- | :-- | :-- |
| `TASK-2026-12-05-014` | Spawn + supervision in `nomadworks-bridge.ts` | AC-1, AC-2 |
| `TASK-2026-12-05-015` | Hindsight client + retain/recall closure hook (depends on 014) | AC-3, AC-4, AC-5, AC-6 |

Documentation closure (AC-7) is owned by the final task and lands in the atomic closure commit with this SCR marked `Implemented`.
