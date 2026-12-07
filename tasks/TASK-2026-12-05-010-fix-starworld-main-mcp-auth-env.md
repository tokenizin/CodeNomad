---
id: TASK-2026-12-05-010
title: Fix starworld-main MCP auth env var (TASK-A of SCR-2026-12-05-002)
complexity: tiny
track: implementation
slice: foundation
status: in_progress
assignee: dev_ops
scr: SCR-2026-12-05-002
origin: TASK-2026-12-05-009 (diagnostics)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-002-restore-failed-mcp-servers.md`
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-009-diagnose-failed-mcp-servers.md` (root cause: missing `ZENSTACK_MCP_STARWORLD_MAIN_CLAIM`; bridge.sh exits 1; env-var name mismatch with `ZENSTACK_STUDIO_AUTH_KEY`).
3. `/Users/alexshapiro/starworld/scripts/zenstack-studio-mcp/bridge.sh` (the `--authorization` requirement).
4. MCP config: `/Users/alexshapiro/starworld/opencode.json` `mcp.starworld-main`.
5. Env files: `/Users/alexshapiro/starworld/.env`, `.env.local`, `/Users/alexshapiro/starworld/CodeNomad/.env` (gitignored; only variable NAMES may appear in commits/logs).

# Scope

TINY fix. Restore `starworld-main` MCP (affects 45/45 agents).

Root cause: `scripts/zenstack-studio-mcp/bridge.sh` requires `${ZENSTACK_MCP_STARWORLD_MAIN_CLAIM}` for `--authorization`; that env var is UNSET. Env files define `ZENSTACK_STUDIO_AUTH_KEY` (name mismatch). The opencode.json `mcp.starworld-main.environment` maps `ZENSTACK_STUDIO_REMOTE_URL` but not the claim/auth var the bridge reads.

# Steps

1. Inspect `bridge.sh` to confirm the exact env var name it reads for `--authorization` (`ZENSTACK_MCP_STARWORLD_MAIN_CLAIM` per diagnostics).
2. Determine whether `ZENSTACK_STUDIO_AUTH_KEY` is the same credential the bridge expects:
   - If yes → fix the `opencode.json` `mcp.starworld-main.environment` mapping to read `{env:ZENSTACK_STUDIO_AUTH_KEY}` into the var name the bridge expects (or set the expected var in the env).
   - If they are distinct credentials → set the correct `ZENSTACK_MCP_STARWORLD_MAIN_CLAIM` value in the runtime env (gitignored `.env*`), do NOT commit secrets.
3. Prefer a config-only fix (map env in `opencode.json`) over adding new secret vars, to keep secrets out of commits.
4. Verify: restart/refresh the engine workspace and `GET /mcp` shows `starworld-main` connected; run the bridge smoke test (no longer exits 1).
5. No secrets in commits/logs; only variable names.

# Acceptance criteria

- AC-1: `GET /mcp` reports `starworld-main` connected after the fix.
- AC-2: No secret values committed; only env var names. `.env*` stays gitignored.
- AC-3: Bridge smoke test succeeds (exit 0) with the mapped env var.

# Constraints

- Tiny, config/env only. No production code changes unless necessary.
- No secret values in any commit/log.
- Do not commit `.env*` files.
- PMA orchestrates post-task sync + commit.

# Definition of done

- starworld-main connected; evidence (redacted `/mcp` status + bridge smoke test) in `evidences/mcp-health/starworld-main/`; no commit yet.

# Post Implementation Task Updates

## dev_ops: Post Implementation Expectations

**Status: PASS (bridge-side) / WARN (AC-1 blocked on proxy-side dependency)**

Fix applied (config-only): `opencode.json` `mcp.starworld-main.environment.ZENSTACK_MCP_STARWORLD_MAIN_CLAIM` remapped from `{env:ZENSTACK_MCP_STARWORLD_MAIN_CLAIM}` (unset) to `{env:ZENSTACK_STUDIO_AUTH_KEY}` (set in `.env`/`.env.local`/`.env.kiri`). No `.env*` edits, no new secrets, no production code changes.

Evidence: `CodeNomad/evidences/mcp-health/starworld-main/` (SUMMARY.md, bridge-smoke-test.log, mcp-status-redacted.md, config-diff-redacted.md) — all redacted, env var names only.

Verification:
- `bridge.sh --self-test` → exit 0 (formal validation gate).
- `bridge.sh starworld-main` with mapped env → build_args passes, forwards non-empty `--authorization` (len 30) → exit 0 (intercepted npx, no network, no secret leak).
- Baseline reproduced: with claim unset, bridge exits 1 ("--authorization is required") — root cause confirmed.
- `opencode.json` JSON validity re-checked after edit.

AC coverage:
- AC-1 (GET /mcp connected): PARTIAL — bridge env gate fixed; full connected also requires (a) engine workspace reload of opencode.json (PMA/engine-owner action) and (b) local proxy on 127.0.0.1:2311, which has a SEPARATE env-var mismatch (`registry.json` studioAuthKeyRef → `{env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN}`, unset). Flagged as open risk / next task.
- AC-2 (no secrets committed): MET — only env var names in diff/logs/evidence; `.env*` untouched and gitignored.
- AC-3 (bridge smoke test exit 0): MET.

No commit made (PMA runs post-task sync + final commit).
