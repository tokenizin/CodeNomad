# TASK-2026-12-05-012 — ObsidianKnowledgeMCP + Brand3dObsidianMCP fix
# Evidence index
# Date: 2026-12-05 | Operator: developer | SCR-2026-12-05-002 (TASK-B)

## Files
- `smoke_handshake.py`            — MCP handshake smoke test (initialize → initialized → tools/list → tools/call) for both vaults; reproducible.
- `logs/handshake-smoke.txt`       — smoke test stdout: per-vault serverInfo.name, tool surface, read_vault_file result.
- `logs/unittest-python.txt`       — `scripts/tests/test_obsidian_mcp_server.py` (22 tests, all OK).
- `logs/unittest-launcher.txt`     — `scripts/tests/test_run_obsidian_mcp_proxy_unset.sh` (ALL PASS).
- `logs/starworld/handshake-transcript.txt` — raw JSON-RPC transcript for the StarWORLD vault.
- `logs/starworld/obsidian-knowledge.txt`   — launcher stderr log for the StarWORLD instance (redacted).
- `logs/brand3d/handshake-transcript.txt`   — raw JSON-RPC transcript for the brand3d vault.
- `logs/brand3d/brand3d-obsidian.txt`       — launcher stderr log for the brand3d instance (redacted).

Note: evidence logs use `.txt` (not `.log`) because `*.log` is gitignored in the
CodeNomad submodule; this keeps the full evidence packet committable.

## What was fixed

### Defect 1 — server-name collision (`scripts/obsidian_mcp_server_mcp.py`)
- `FastMCP(...)` was constructed at import time with a hardcoded name
  `"ObsidianKnowledgeMCP"`, before `main()` parsed `--vault`. Both configured
  instances therefore reported the same `serverInfo.name` and the engine logged
  "Connection closed" for the second one.
- Fix: added `server_name_for_vault(vault_path)` + `_preparse_vault(argv)` and
  derive `SERVER_NAME` from `--vault` (or `OBSIDIAN_VAULT_ROOT` / default) BEFORE
  `FastMCP` construction. Mapping:
    - `docs/starworld` → `ObsidianKnowledgeMCP` (default)
    - `docs/brand3d`   → `Brand3dObsidianMCP`
    - other vaults     → `ObsidianKnowledgeMCP-<leaf>` (deterministic, no collision)
  - `main()` now reuses `_resolve_vault_arg()` (DRY) for `--vault` handling.
  - Tool surface (`read_vault_file`, `search_vault`) and the path-traversal guard
    are unchanged.

### Defect 2 — proxy env + silent stderr (`scripts/run-obsidian-mcp.sh`)
- The launcher did not unset proxy env and dropped all server stderr (OpenCode's
  log drops MCP stderr), so vault-not-found / import errors were silent.
- Fix (mirrors `scripts/agent-skills-mcp.sh`):
    - Unset `HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
      NO_PROXY no_proxy` before launching the server.
    - Per-server stderr log file: `~/.local/state/obsidian-mcp/<slug>.log`
      (override: `OBSIDIAN_MCP_LOG_DIR`). Slug derived from `--vault` so the two
      configured servers get distinct logs (`obsidian-knowledge.log` /
      `brand3d-obsidian.log`).
    - Logs env-var NAMES only, never values. Dep-check and exec stderr routed to
      the log. Args contract and vault handling unchanged.

## Verification

### Handshake smoke test (both vaults) — GREEN
```
{"label":"ObsidianKnowledgeMCP (docs/starworld)","ok":true,
 "serverInfo.name":"ObsidianKnowledgeMCP","protocolVersion":"2024-11-05",
 "tools":["read_vault_file","search_vault"],
 "read_vault_file":{"path":"whitepaper_seed.md","has_content":true,"is_error":false}}
{"label":"Brand3dObsidianMCP (docs/brand3d)","ok":true,
 "serverInfo.name":"Brand3dObsidianMCP","protocolVersion":"2024-11-05",
 "tools":["read_vault_file","search_vault"],
 "read_vault_file":{"path":"domains/Brand-3D-Pipeline.md","has_content":true,"is_error":false}}
ALL_OK=True
DISTINCT_NAMES=True ['ObsidianKnowledgeMCP','Brand3dObsidianMCP']
```
Each run: `initialize` → `notifications/initialized` → `tools/list` →
`tools/call read_vault_file` on a known vault file. Proves AC-1, AC-2, AC-3 and
that vault routing still works (AC-5) with proxy env deliberately seeded.

### Unit tests — GREEN (100%)
- `scripts/tests/test_obsidian_mcp_server.py` — 22 tests, all OK (name
  derivation, `--vault`/`--vault=`/env pre-parse, import-time SERVER_NAME per
  vault via clean subprocess, tool surface, FastMCP instance wiring, traversal
  guard). Stdlib `unittest` — no new dependency.
- `scripts/tests/test_run_obsidian_mcp_proxy_unset.sh` — ALL PASS (proxy env
  unset before server launch via a fake python; per-server log slug distinct for
  default vs `--vault docs/brand3d`; log records env-var NAMES, never values).

### `GET /mcp` (engine runtime) — pending PMA workspace reload
The engine's `/mcp` status is served on the per-workspace OpenCode port behind a
randomly-generated Basic-auth password held only in the running engine's memory
(`generateOpencodeServerPassword`), so this subagent cannot query it directly —
same constraint documented in TASK-2026-12-05-010. Additionally, the running
MCP stdio children were spawned BEFORE this fix, so a workspace reload is
required for the engine to re-spawn them with the fixed launcher/python. The
handshake smoke test above is the definitive proof the servers will report
`connected` once the PMA reloads the workspace.

## Acceptance criteria coverage
- AC-1 (ObsidianKnowledgeMCP connected): MET at protocol level (handshake +
  tools/call GREEN). Engine `/mcp` = connected pending PMA workspace reload.
- AC-2 (Brand3dObsidianMCP connected): MET at protocol level (handshake +
  tools/call GREEN). Engine `/mcp` = connected pending PMA workspace reload.
- AC-3 (distinct serverInfo.name, no collision): MET — `ObsidianKnowledgeMCP`
  vs `Brand3dObsidianMCP`; verified by `DISTINCT_NAMES=True` + 6 unit tests.
- AC-4 (launcher unsets proxy + writes stderr log; no secret values): MET —
  bash unit test + smoke test both seeded proxy vars and confirmed unset; log
  contains env-var NAMES only; evidence logs redacted of operator paths.
- AC-5 (tool surface unchanged; tests pass): MET — `read_vault_file` +
  `search_vault` present and functional in both vaults; traversal guard intact;
  22 Python + 4 bash tests pass; no prior tests existed for this module.

## No commit made — PMA runs post-task sync + final commit.
