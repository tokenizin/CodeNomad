---
id: TASK-2027-01-01-002
title: CodeNomad model-sync — stop EACCES spam from sibling-user config glob
complexity: tiny
track: implementation
slice: polish
specialists: [developer]
scr_id: null
created: 2027-01-01
enforce: []
parent: TASK-2027-01-01-001
---

# TASK-2027-01-01-002 — CodeNomad model-sync EACCES spam from sibling-user glob

## Description

Every model-sync attempt on this host logs:

```
[WARN] [model-sync] Could not remove models from /Users/stas/.config/opencode/opencode.json: EACCES: permission denied, open '/Users/stas/.config/opencode/opencode.json'
```

**Root cause (confirmed by source inspection):** `findAllOpencodeJsonPaths()` in `packages/server/src/model-sync/opencode-config.ts:59-71` intentionally globs sibling-user configs on multi-user hosts (`/Users/*/config/opencode/opencode.json`). The glob is **by design** — it finds real per-user configs that symlink dedup would miss. The problem is downstream: `model-removal.ts:37-39` catches the write error and logs it at WARN level **every single sync cycle**, even though this host's operator can never write to another user's config.

The glob discovering sibling paths is correct behavior. Treating an unavoidable EACCES on a foreign user's config as a warning-worthy failure is not.

## Fix

In `packages/server/src/model-sync/model-removal.ts`, when the removal target path is **outside the current user's home** (`configHome()`), downgrade the EACCES log from WARN to DEBUG (or skip it entirely). The path was discovered by an intentional cross-user glob; failing to write it is expected, not a defect.

Keep WARN for EACCES on paths the operator *should* be able to write (own home, workspace root).

## Acceptance Criteria

- **AC-1**: After the fix, a model-sync cycle on this host produces **zero** WARN-level log lines mentioning `/Users/stas/` (or any non-operator user path).
- **AC-2**: EACCES on the operator's **own** config paths still logs at WARN (the downgrade must not silence genuine failures).
- **AC-3**: `bun run test` in the CodeNomad repo passes with no new failures attributable to this change.
- **AC-4**: The change is covered by a unit test asserting the log-level decision (foreign-path EACCES → not WARN; own-path EACCES → WARN).

## Dependencies

- None. This is independent of TASK-2027-01-01-001 AC-2/AC-3 (server restart).
- Do NOT touch `packages/server/src/auth/*` or `packages/ui/src/components/starguard-back-link.tsx` or `packages/ui/src/lib/reconnection-manager.ts` — those have uncommitted changes from a parallel task.

## References

- `packages/server/src/model-sync/opencode-config.ts:59-71` (the glob)
- `packages/server/src/model-sync/model-removal.ts:37-39` (the catch + WARN log)
- Parent task: `tasks/todo/TASK-2027-01-01-001-codenomad-workspace-initialization-fix.md` (AC-4)

---

# Post Implementation Updates

## developer: Post Implementation Expectations

- `packages/server/src/model-sync/model-removal.ts` now decides the log level for a
  per-config removal write failure via `removalFailureLogLevel()`: EACCES on a path
  **outside the operator's `configHome()`** (the sibling-user glob target, e.g.
  `/Users/stas/.config/opencode/opencode.json`) → `log.debug` (no line at the default
  `info` level); everything else (own-home EACCES, non-EACCES on any path) → `log.warn`.
- New pure helper `isWithinOperatorHome(configPath, home)` (prefix/sep-correct,
  no naive `startsWith` collision) plus `removalFailureLogLevel(configPath, error, home?)`
  are exported so the decision is unit-testable without touching the filesystem or
  `process.env.HOME`.
- New test file `packages/server/src/model-sync/model-removal.test.ts` (10 tests,
  isolated) asserts AC-1/AC-2/AC-4: foreign-path EACCES → not WARN; own-path EACCES →
  WARN; non-EACCES on a foreign path → WARN; null/undefined error → WARN.
- No new test failures attributable to this change (baseline vs final comparison:
  2542→2552 pass, **58→58 fail** — the 58 are pre-existing and unrelated).
- No commit/push (PMA owns commit authority). Changes left in the working tree.

## Reopen History

- (none yet)