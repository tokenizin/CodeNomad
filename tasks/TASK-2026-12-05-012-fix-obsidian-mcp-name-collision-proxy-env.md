---
id: TASK-2026-12-05-012
title: Fix ObsidianKnowledgeMCP + Brand3dObsidianMCP (server-name collision + proxy env) — TASK-B of SCR-2026-12-05-002
complexity: standard
track: implementation
slice: logic
status: in_progress
assignee: developer
scr: SCR-2026-12-05-002
origin: TASK-2026-12-05-009 (diagnostics)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-002-restore-failed-mcp-servers.md`
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-009-diagnose-failed-mcp-servers.md` (root cause: hardcoded `FastMCP("ObsidianKnowledgeMCP")` name collision; `run-obsidian-mcp.sh` does not unset proxy env).
3. `/Users/alexshapiro/starworld/scripts/obsidian_mcp_server_mcp.py` (line ~48-51: `FastMCP("ObsidianKnowledgeMCP", ...)` hardcoded before `main()` parses `--vault`).
4. `/Users/alexshapiro/starworld/scripts/run-obsidian-mcp.sh` (no proxy unset; no stderr log).
5. `/Users/alexshapiro/starworld/scripts/agent-skills-mcp.sh` (reference launcher: unsets `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` lines ~24-25 + stderr-to-file log).
6. MCP config: `/Users/alexshapiro/starworld/opencode.json` `mcp.ObsidianKnowledgeMCP` and `mcp.Brand3dObsidianMCP`.

# Scope

Fix both Obsidian MCP servers so `GET /mcp` reports them connected. Two defects:

## Defect 1 — server-name collision (obsidian_mcp_server_mcp.py)
- Derive the `FastMCP` server name from `--vault`/env so each instance is unique:
  - `ObsidianKnowledgeMCP` for default/starworld vault.
  - `Brand3dObsidianMCP` for `docs/brand3d` vault.
- Parse `--vault` **before** constructing `FastMCP` (currently hardcoded at import time before arg parsing).
- Keep the existing tool surface (`read_vault_file`, `search_vault`) and behavior unchanged.

## Defect 2 — proxy env not cleared (run-obsidian-mcp.sh)
- Mirror `agent-skills-mcp.sh`: unset `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (and `http_proxy`/`https_proxy`/`no_proxy`) before launching the python server.
- Add a per-server stderr log file (like agent-skills) so failures are no longer silent (opencode drops MCP stderr).
- Do not change the vault path handling or args contract.

# Steps

1. Edit `scripts/obsidian_mcp_server_mcp.py` to parse `--vault` before `FastMCP` construction and set a unique server name per vault.
2. Edit `scripts/run-obsidian-mcp.sh` to unset proxy vars and add stderr logging.
3. Verify both servers via handshake smoke test (initialize → initialized → tools/list) and `GET /mcp` (engine workspace reload may be needed).
4. No secrets in commits/logs.

# Acceptance criteria

- AC-1: `GET /mcp` reports `ObsidianKnowledgeMCP` connected.
- AC-2: `GET /mcp` reports `Brand3dObsidianMCP` connected.
- AC-3: The two instances report distinct `serverInfo.name` (no collision).
- AC-4: `run-obsidian-mcp.sh` unsets proxy env and writes a stderr log; no secret values committed.
- AC-5: Tool surface (`read_vault_file`, `search_vault`) unchanged; existing tests pass.

# Constraints

- 100% automated test pass rate (add/extend unit tests for name derivation + launcher proxy unset if feasible).
- Use `edit` for existing files; `write` for new files only.
- No secret values in any commit/log.
- Do not commit `.env*`.
- PMA orchestrates post-task sync + final commit.
- No production behavior changes beyond MCP startup/name/proxy/log.

# Evidence packet

Produce under `evidences/mcp-health/obsidian/`:
- `SUMMARY.md` — what was fixed + AC mapping.
- `logs/` — handshake smoke tests (both vaults), `/mcp` status (redacted), stderr log sample.
- `screenshots/` — not mandatory (no UI), optional.

# Definition of done

- Both Obsidian servers connected; tests pass; evidence produced; no commit yet; report handed to PMA.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- `scripts/obsidian_mcp_server_mcp.py`: `--vault` is pre-parsed before `FastMCP`
  construction; `SERVER_NAME` is derived per vault (`ObsidianKnowledgeMCP` for
  docs/starworld, `Brand3dObsidianMCP` for docs/brand3d, deterministic leaf name
  otherwise). `main()` reuses `_resolve_vault_arg()` (DRY). Tool surface and
  traversal guard unchanged.
- `scripts/run-obsidian-mcp.sh`: unsets HTTP_PROXY/HTTPS_PROXY/ALL_PROXY/NO_PROXY
  (+ lowercase) and writes a per-server stderr log
  (`~/.local/state/obsidian-mcp/<slug>.log`, override `OBSIDIAN_MCP_LOG_DIR`)
  with distinct slugs `obsidian-knowledge` / `brand3d-obsidian`. Logs env-var
  NAMES only. Args contract unchanged.
- New tests: `scripts/tests/test_obsidian_mcp_server.py` (22 unittests, GREEN)
  and `scripts/tests/test_run_obsidian_mcp_proxy_unset.sh` (4 cases, GREEN).
- New reproducible smoke test:
  `CodeNomad/evidences/mcp-health/obsidian/smoke_handshake.py` — handshake
  (initialize → initialized → tools/list → tools/call) GREEN for both vaults;
  `DISTINCT_NAMES=True`.
- Evidence packet: `CodeNomad/evidences/mcp-health/obsidian/` (SUMMARY.md +
  logs/ + smoke_handshake.py). Evidence logs redacted of operator paths; no
  secret values present.
- `scripts/codemap.yml` updated: added `obsidian_mcp_server_mcp.py`,
  `run-obsidian-mcp.sh`, both test files, and `obsidian-mcp:test*` /
  `obsidian-mcp:smoke` commands (rectified pre-existing shadow-file gap).
- `GET /mcp` connected for both servers PENDING PMA engine workspace reload
  (running MCP children predate the fix; engine /mcp auth is an in-memory
  generated password — same constraint as TASK-2026-12-05-010). Protocol-level
  smoke test is the definitive proof the servers will report connected.
- Discrepancy noted (out of scope, follow-up recommended):
  `scripts/obsidian_mcp_server.py` (full-mode SSE :5100 + Flask HTTP) still
  hardcodes `FastMCP("ObsidianKnowledgeMCP")` at line 150. It is NOT in the
  failing /mcp path (opencode.json launches the stdio `_mcp.py` via the shell
  launcher), but shares the same collision class if ever launched for two
  vaults. Recommend a follow-up task to extract `server_name_for_vault` into a
  shared helper and reuse it there.
- No commit made; PMA runs post-task sync + final commit.
