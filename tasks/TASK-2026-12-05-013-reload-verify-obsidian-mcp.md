---
id: TASK-2026-12-05-013
title: Reload CodeNomad engine workspace + verify Obsidian MCP servers connected via GET /mcp
complexity: tiny
track: investigation
slice: qa
status: in_progress
assignee: dev_ops
scr: SCR-2026-12-05-002
origin: TASK-2026-12-05-012 (Obsidian fix; protocol-level verified; engine /mcp pending reload)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-012-fix-obsidian-mcp-name-collision-proxy-env.md` (fix + evidence; /mcp pending workspace reload).
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-009-diagnose-failed-mcp-servers.md` (engine port/auth pattern).
3. `/Users/alexshapiro/starworld/CodeNomad/packages/server/src/workspaces/manager.ts` (`restart` path).

# Scope

TINY verification. Reload the running CodeNomad engine workspace for TokenizinAgency so MCP children re-spawn via the fixed launcher, then query `GET /mcp` and confirm:
- `ObsidianKnowledgeMCP` → connected
- `Brand3dObsidianMCP` → connected
- distinct `serverInfo.name` (no collision)
- `starworld-main` status (expected still failed/blocked on start-proxies.sh defects — record only)

# Steps

1. Identify the running workspace id/port (from `GET /api/workspaces` or prior evidence: workspace `mx94xppo`/port 4096 or current).
2. Restart/reload the engine workspace via the CodeNomad workspace manager (`restart(id)` or the established restart path). Do NOT change config.
3. After reload, query `GET /mcp` (use the workspace Basic auth from env; redact secrets) and record status for all 13 servers.
4. Confirm Obsidian servers connected; record starworld-main still blocked (expected).
5. No secrets in logs.

# Acceptance criteria

- AC-1: `GET /mcp` reports `ObsidianKnowledgeMCP` connected after reload.
- AC-2: `GET /mcp` reports `Brand3dObsidianMCP` connected after reload.
- AC-3: No secrets exposed; starworld-main status recorded (blocked expected).

# Constraints

- Tiny, no code/config changes. Reload only.
- No secrets in logs.
- PMA orchestrates post-task sync + commit after verification.

# Definition of done

- Obsidian servers confirmed connected via `GET /mcp`; evidence (redacted) in `evidences/mcp-health/obsidian/`; report handed to PMA.

# Post Investigation Task Updates

## dev_ops: Post Implementation Expectations

- (to be filled by assignee)
