---
id: TASK-2026-12-05-014
title: Wire orchestrator session spawn + supervision into nomadworks-bridge
complexity: standard
track: implementation
slice: core
status: todo
assignee: developer
scr: SCR-2026-12-05-003
origin: SCR-2026-12-05-003 §7.2 (approved 2026-12-05)
created: 2026-12-05
depends_on: none
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-003-wire-orchestrator-spawn-hindsight-bridge.md` (approved; §7.1 resolutions are binding).
2. `/Users/alexshapiro/starworld/CodeNomad/docs/core/orchestrator_dispatch_protocol.md` (§2.3 spawn rules, §2.4 frontmatter schema).
3. `/Users/alexshapiro/starworld/CodeNomad/packages/server/src/server/routes/nomadworks-bridge.ts` (target file; note `createTaskFile`, `watchTask`, `ProgressEventBus`, `normalizeStatus`).
4. `/Users/alexshapiro/starworld/CodeNomad/packages/server/src/server/__tests__/nomadworks-bridge-watchers.test.ts` (existing test patterns to extend).
5. `/Users/alexshapiro/starworld/CodeNomad/codemap.yml`.

# Scope

IMPLEMENTATION. Add spawn + supervision to the NomadWorks bridge only. No Hindsight work (that is TASK-2026-12-05-015). No status-vocabulary or lane-semantics changes.

Deliverables:

1. **Spawn directive.** `CreateTaskParams` (and the `nomadworks_invoke` WS handler + `invokePmaNode`) accept an optional spawn directive: `{ command, args?, cwd?, env?, sessionIdHint? }`.
2. **Managed child process.** When a spawn directive is present, the bridge starts the orchestrator as a managed child process (`node:child_process` spawn, detached from the request lifecycle) and tracks it in a module-level registry keyed by `taskId`.
3. **Atomic spawn record.** On successful spawn, write `orchestrator_session_id`, `orchestrator_pid`, `dispatched_at` (ISO 8601) into the task-file frontmatter in the same write that finalizes task creation — the three fields are never partially written, and are absent (not empty) when no spawn directive is given.
4. **Attach mode.** If the directive carries only a `sessionIdHint` (no `command`), record `orchestrator_session_id` without spawning a process (per SCR §7.1 resolution 1).
5. **Exit supervision.** Observe child `exit`/`error` events and map them to canonical status transitions through the existing `ProgressEventBus`: clean exit 0 → `completed`; non-zero exit or spawn error → `failed` (with `errorMessage` in frontmatter). No new polling loop — reuse `watchTask`/event-bus delivery.
6. **Cleanup.** On terminal status, remove the task from the spawn registry and kill any still-running child (bounded SIGTERM → SIGKILL after a short grace period).
7. **Tests.** Unit tests covering: spawn-record atomicity; fields absent without directive; attach mode; exit-0 → completed; non-zero exit → failed; cleanup kills lingering child. Follow the existing watcher test file's patterns.

# Constraints

- Do not change `normalizeStatus`, `STATUS_ALIASES`, or lane semantics.
- Do not introduce fs.watch polling for process supervision; the event bus is the delivery path.
- Keep the change within `nomadworks-bridge.ts` + its tests unless a shared helper is genuinely required (then a new module under `packages/server/src/server/routes/`).
- Secrets in spawn `env` must not be logged or written to the task file.

# Acceptance criteria

- AC-1 (SCR): Spawned tasks carry `orchestrator_session_id` / `orchestrator_pid` / `dispatched_at` written atomically with task creation; tasks without a spawn directive have the fields absent.
- AC-2 (SCR): Child exit is observed and mapped to a canonical status transition via the existing event bus; no polling loop introduced.

# Definition of done

- All new + existing bridge tests pass (100% pass rate policy).
- Evidence packet in `evidences/TASK-2026-12-05-014-wire-orchestrator-spawn-supervision-bridge/` (SUMMARY.md + logs/).
- Post Implementation Task Updates section filled.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- (to be filled by assignee)
