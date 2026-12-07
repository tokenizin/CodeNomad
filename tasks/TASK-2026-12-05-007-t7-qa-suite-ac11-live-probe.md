---
id: TASK-2026-12-05-007
title: T7 — full QA suite + AC-11 live tool-calling probe
complexity: standard
track: implementation
slice: qa
status: done
commit: f7cc0669a
assignee: qa_engineer
scr: SCR-2026-12-05-001
design: docs/features/model-picker/TECH_NOTES.md
origin: TASK-2026-12-05-006 (T6 committed as 7b54f8fb0)
depends_on: TASK-2026-12-05-003 (22eebbcab), 004 (90873a3bf), 006 (7b54f8fb0)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-001-model-picker-capability-source-reconciliation.md`
2. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/TECH_NOTES.md` — §4.2 test plan, AC-11 live probe protocol.
3. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/UI_NOTES.md`
4. Evidence so far: `/Users/alexshapiro/starworld/CodeNomad/evidences/model-picker-capability-source-reconciliation/SUMMARY.md`
5. Codemap commands: `npm run typecheck --workspace @neuralnomads/codenomad`; `npm run build --workspace @neuralnomads/codenomad`.

# Scope

T7: execute the full automated test suite end-to-end and the AC-11 live tool-calling probe. Capture full picker screenshots against a freshly-restarted engine. No new production code; tests only (if gaps found, report to PMA — do not implement fixes outside QA scope).

## Automated suite
- Run `npm run typecheck --workspace @neuralnomads/codenomad` + `@codenomad/ui`.
- Run the full test suite (server + UI). Assert 100% pass, 0 skip, 0 fail. Record logs.
- If the pre-existing JEV tool-gate env failure (from T4-T5 review) appears, reproduce against baseline to confirm it is environmental and not caused by T1-T6; record it.

## AC-11 live tool-calling probe
- Restart the CodeNomad workspace engine so `/api/local-engine/providers` (T5) is active.
- With a permissive agent (e.g. `opencoder` or `product_manager`), send a single minimal prompt to the reported listed model (`opencode` provider, `Ctx: ~1.0M`, `toolcall:true`) that requires a read/grep tool.
- Assert the engine emits at least one tool-call part and returns a tool result.
- Redact any secret/key in captured payloads. Refer to the model as "reported listed model (provider prefix `opencode`, `Ctx: ~1.0M`)" in evidence.
- Single paid prompt, minimal tokens.

## Full picker screenshots
- Capture picker with live model rows: unknown vs false vs supported capability states + agent plugin/MCP banner collapsed/expanded.
- Place under `evidences/.../screenshots/`.

# Out of scope

- T8 docs/codemap/stale annotation. Do NOT edit production code. If a test gap is found, report to PMA for a follow-up task. Do NOT implement SCR-002 MCP fixes.

# Acceptance criteria (traceable to SCR)

- **AC-10 (full)** — Full automated test suite passes at 100%; logs in evidence.
- **AC-11** — Live tool-calling probe: a `toolcall:true` `opencode` model with a permissive agent executes a tool; evidence (redacted) in logs.
- **AC-1/AC-3/AC-7 (visual)** — Full picker screenshots show correct capability states + banner.

# Constraints

- 100% automated test pass rate. No failing/skipped tests (pre-existing env failure must be documented as environmental, not a regression).
- No commits. PMA orchestrates post-task sync + final commit.
- Redact secrets in all evidence.
- Minimal API spend for AC-11.

# Evidence packet

Produce under `evidences/model-picker-capability-source-reconciliation/` (append):
- `SUMMARY.md` — update with T7 + AC-10/AC-11/visual AC mapping.
- `logs/` — full suite log, AC-11 probe log (redacted).
- `screenshots/` — full picker states + banner.

# Definition of done

- T7 complete; full suite + AC-11 pass; evidence with screenshots/logs; no commit; report handed to PMA.

# Post Implementation Task Updates

## qa_engineer: Post Implementation Expectations

- Full automated suite (SCR-relevant) passes at 100%: UI 106/0/0, server SCR node:test 125/0/0, bun providers-route 3/0, bun voice-chat-union 11/0 = 245/245, 0 fail, 0 skip. Logs in `evidences/.../logs/`.
- Typecheck both workspaces exit 0; server build exit 0.
- JEV tool-gate failure (`jev-tool-gate.test.ts` "is inert when the gate is off") confirmed pre-existing/environmental: JEV code path byte-identical between baseline `6956ed4f9` and HEAD; reproduced identically at baseline via git worktree (5 pass / 1 fail / 0 skip). Not a T1-T6 regression.
- AC-11 live probe PASSES: a reported listed model (provider prefix `opencode`, Ctx ~1.0M, `toolcall:true`, free-tier) with the permissive `general` agent emitted a `read` tool-call part (`ToolPart type=tool, state.status=completed`) and returned the tool result (package.json content). Evidence redacted in `logs/t7-ac11-probe.log`.
- Full picker screenshots captured against the live engine (T5 `/api/local-engine/providers` active): banner collapsed + expanded (6/11 MCP connected, 5 failed, SCR-002 ref), and live model rows showing supported (colored icons) vs false (greyed + slash) capability states. The `unknown` chip does not occur live (correct — T1-T3 engine-primary fix means every listed model gets capabilities); unknown rendering proven by T6 standalone HTML + unit tests.
- No production code changes. No commits. Probe sessions cleaned up. Temp files cleaned up.
- Evidence packet updated: `SUMMARY.md` (T7 section + AC-10/AC-11/AC-1/AC-3/AC-7 mapping), `logs/` (9 fresh T7 logs), `screenshots/` (4 new T7 screenshots).
