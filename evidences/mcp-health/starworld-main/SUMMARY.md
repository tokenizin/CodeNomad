# TASK-2026-12-05-010 — starworld-main MCP auth env var fix
# Evidence index
# Date: 2026-12-05 | Operator: dev_ops | SCR-2026-12-05-002

## Files
- `bridge-smoke-test.log`   — bridge.sh --self-test (exit 0) + build_args gate before/after
- `mcp-status-redacted.md`  — redacted /mcp status: baseline, post-fix, AC-1 dependency note
- `config-diff-redacted.md` — isolated redacted opencode.json diff (env var names only)

## Result
- Config-only fix applied to opencode.json mcp.starworld-main.environment:
  ZENSTACK_MCP_STARWORLD_MAIN_CLAIM now sourced from {env:ZENSTACK_STUDIO_AUTH_KEY}.
- Bridge validation gate verified: --self-test exit 0; build_args passes with
  mapped var (forwards non-empty --authorization, len 30).
- AC-1 (GET /mcp connected) PARTIAL: bridge side fixed; full connected also
  requires engine workspace reload + proxy-side env-var mismatch resolution
  (registry.json studioAuthKeyRef → {env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN},
  currently unset). Flagged for PMA.
- AC-2 (no secrets committed): met — only env var names in diff/logs/evidence.
- AC-3 (bridge smoke test exit 0): met.
- No commit made (PMA runs post-task sync + final commit).
