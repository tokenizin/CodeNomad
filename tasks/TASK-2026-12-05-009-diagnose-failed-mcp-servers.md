---
id: TASK-2026-12-05-009
title: Diagnose 4 failed MCP servers (HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main)
complexity: standard
track: investigation
slice: foundation
status: done
assignee: dev_ops
scr: SCR-2026-12-05-002
origin: TASK-2026-12-05-001 (runtime validation found 4/13 MCP failed)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-002-restore-failed-mcp-servers.md` (approved).
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-001-runtime-validate-model-picker-capability-wiring.md` (runtime evidence: `/mcp` status, 9 connected / 4 failed "Connection closed").
3. MCP config: `/Users/alexshapiro/starworld/opencode.json` `mcp` block; `/Users/alexshapiro/.config/opencode/opencode.json` if present; CodeNomad workspace manager MCP wiring (`packages/server/src/workspaces/manager.ts`).
4. `/Users/alexshapiro/starworld/CodeNomad/codemap.yml`.

# Scope

INVESTIGATION ONLY. No code/config changes (unless a trivial safe fix is obvious and low-risk; otherwise report). Determine per-server root cause for the 4 failed MCP servers:

- HyperAgent
- ObsidianKnowledgeMCP
- Brand3dObsidianMCP
- starworld-main

For each server, determine:
- Configuration source (opencode.json `mcp` entry: command, args, env, cwd, url/transport).
- Process state: is the underlying process running? (e.g. `pgrep`, `ps`, launchd, sidecar script). Missing binary? Missing env var (API key/token)? Wrong path?
- Auth: invalid/expired token, missing secret, wrong scope.
- Version/compat: MCP protocol version mismatch, runtime version drift (Bun/Node), broken after a dependency upgrade.
- Network: endpoint unreachable, DNS, TLS, localhost port not listening, firewall.
- Whether the server is still required or obsolete (e.g. Brand3dObsidianMCP, starworld-main may be legacy).

# Steps

1. Dump effective `mcp` config for the 4 servers from `/config` (engine) and the opencode.json source.
2. Dump `GET /mcp` runtime status for the running workspace; capture error text (redact secrets).
3. For each server, attempt to start/inspect the underlying process or endpoint; capture logs/stderr.
4. Classify root cause per server: process missing / auth / version / network / obsolete.
5. Recommend per-server fix or disable-with-rationale. Identify agent `mcp`/`tools` maps referencing each (e.g. `opencoder` lists HyperAgent/ObsidianKnowledgeMCP/Brand3dObsidianMCP).
6. No fixes in this task unless trivial and safe; produce findings + recommended fix tasks for PMA.

# Acceptance criteria

- AC-1: Per-server root cause identified with evidence (config, process state, logs, network) for all 4.
- AC-2: Per-server recommendation: restore path or disable-with-rationale; agent map impact noted.
- AC-3: No secrets exposed in findings; no production changes unless trivial safe fix.

# Definition of done

- Diagnostics report handed to PMA; recommended fix tasks created (not implemented here).

# Post Investigation Task Updates

## dev_ops: Post Implementation Expectations

- (to be filled by assignee)
