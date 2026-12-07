---
id: SCR-2026-12-05-002
title: "Restore failed MCP servers (HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main)"
status: Approved
date: 2026-12-05
author: product_manager
reviewer: product_owner (approved 2026-12-05); diagnostics task next, then architect review if fixes warrant
complexity: standard
track: spec
slice: foundation
origin_task: TASK-2026-12-05-001 (runtime validation found 4 of 13 MCP servers failed)
related_scr: SCR-2026-12-05-001
---

# SCR-2026-12-05-002 — Restore failed MCP servers

**Status: Approved (2026-12-05) by product owner.** Diagnostics task is the next gate to determine per-server root cause, then fix task(s). No implementation of fixes until diagnostics report.

## 1. Deliverables

- This SCR — truth anchor for MCP health restoration.
- Diagnostics task (after approval) to determine per-server failure cause.
- Fix task(s) per server once root cause is known.

## 2. Problem and motivation

Runtime validation (`TASK-2026-12-05-001`) dumped `GET /mcp` for the running CodeNomad workspace (`mx94xppo` = TokenizinAgency). 13 MCP servers are registered in `/config` `mcp`; runtime status:

- **Connected (9):** OpenZeppelinSolidityContracts, OpenZeppelinConfidentialContracts, chrome-devtools, Tavily, Deepgram, browse, augment-context-engine, redis-server, agent-skills.
- **Failed (4):** HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main — "Connection closed".

MCP is global per engine instance + per agent and model-independent. The 4 failures degrade the agent tool surface (e.g. `opencoder` agent lists `HyperAgent`, `ObsidianKnowledgeMCP`, `Brand3dObsidianMCP` in its `mcp`/`tools`). This is independent of the model picker capability defect (SCR-2026-12-05-001) but was found during the same investigation.

## 3. Goals and non-goals

**Goals**
1. All 4 failed MCP servers return `connected` in `GET /mcp`, or are explicitly disabled/removed with documented rationale if a server is no longer used.
2. Agent `mcp`/`tools_add`/`tools`/`permission` maps updated to match reality.
3. Regression/health check added so MCP failures surface before agent use.

**Non-goals**
- Model picker capability changes (SCR-2026-12-05-001).
- Engine tool-gating changes.
- Adding new MCP servers.

## 4. Exact product behaviour

- `GET /mcp` reports each registered server as `connected` or a actionable `failed` reason; no silent "Connection closed" without diagnostics.
- A server that cannot be restored is disabled in effective config with a recorded rationale; agents that referenced it are updated.
- MCP health is verified at workspace readiness (`warmInstanceInteractiveRoutes`) and failures are surfaced in the UI/agent surface, not hidden.

## 5. Acceptance criteria

- **AC-1 — Diagnostics.** Per-server root cause for HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main failures (process not running, auth, path, env, version, network).
- **AC-2 — Restoration or disabling.** Each server is `connected` in `GET /mcp`, or disabled with documented rationale and agent maps updated.
- **AC-3 — Agent maps.** No agent lists a non-functional MCP server in `mcp`/`tools` unless it is connected.
- **AC-3 — Health check.** A workspace readiness MCP health check exists and surfaces failures.
- **AC-4 — No secret exposure.** MCP keys/tokens are not leaked in diagnostics or `/mcp` output.
- **AC-5 — Documentation.** Effective `mcp` configuration documented; failed/disabled servers recorded.

## 6. Open questions

1. Are the 4 failed servers still required, or are any obsolete (e.g. Brand3dObsidianMCP, starworld-main)?
2. Are failures due to missing env vars, dead processes, auth, or version drift?
3. Should MCP health block workspace readiness or only warn?

## 7. Approval

- **Status:** Draft. Pending product-owner approval, then diagnostics task.
- **Out of scope:** model picker capability (SCR-2026-12-05-001).
