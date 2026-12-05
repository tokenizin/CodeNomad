---
id: TASK-2026-12-05-011
title: Fix starworld-main proxy auth env var (registry.json studioAuthKeyRef) — TASK-A2 of SCR-2026-12-05-002
complexity: tiny
track: implementation
slice: foundation
status: in_progress
assignee: dev_ops
scr: SCR-2026-12-05-002
origin: TASK-2026-12-05-010 (bridge fix done; full /mcp connected blocked by proxy-side mismatch)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-002-restore-failed-mcp-servers.md`
2. `/Users/alexshapiro/starworld/CodeNomad/tasks/TASK-2026-12-05-010-fix-starworld-main-mcp-auth-env.md` (bridge fix + evidence).
3. `/Users/alexshapiro/starworld/scripts/zenstack-studio-mcp/start-proxies.sh` and `registry.json` (`studioAuthKeyRef = {env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN}` for starworld-main).
4. Env files: `/Users/alexshapiro/starworld/.env`, `.env.local` (gitignored; only var NAMES in commits/logs).

# Scope

TINY fix. Unblock full `starworld-main` MCP connected status. The bridge auth var was fixed in TASK-2026-12-05-010; the remaining blocker is the local proxy on `127.0.0.1:2311` which reads `ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN` (unset) from `registry.json`, while only `ZENSTACK_STUDIO_AUTH_KEY` is set.

# Steps

1. Inspect `registry.json` for `starworld-main` `studioAuthKeyRef`.
2. Determine whether `ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN` is the same credential as `ZENSTACK_STUDIO_AUTH_KEY`:
   - If same (alias) → remap `registry.json` `studioAuthKeyRef` to `{env:ZENSTACK_STUDIO_AUTH_KEY}` (config-only, no new secret).
   - If distinct → set `ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN` in gitignored `.env*` (no secrets committed).
   - If uncertain, escalate to `infra_sme`/`technical_architect` before changing; do not guess.
3. Start/refresh `scripts/zenstack-studio-mcp/start-proxies.sh` and verify the proxy on `127.0.0.1:2311` is up.
4. Verify `GET /mcp` shows `starworld-main: connected` (engine workspace reload may be needed).
5. No secrets in commits/logs; only variable names.

# Acceptance criteria

- AC-1: `GET /mcp` reports `starworld-main` connected.
- AC-2: No secret values committed; only env var names; `.env*` gitignored.
- AC-3: Proxy on `127.0.0.1:2311` running; bridge→proxy handshake succeeds.

# Constraints

- Tiny, config/env only. No production code changes.
- No secret values in any commit/log.
- Do not commit `.env*`.
- PMA orchestrates post-task sync + commit.

# Definition of done

- starworld-main connected; evidence (redacted `/mcp` + proxy status) in `evidences/mcp-health/starworld-main/`; no commit yet.

# Post Implementation Task Updates

## dev_ops: Post Implementation Expectations

**Status: PASS (auth-var fix, in scope) / WARN (AC-1 + AC-3 blocked on SEPARATE, newly discovered start-proxies.sh defects — escalated, not in this task's config-only scope)**

Fix applied (config-only): `scripts/zenstack-studio-mcp/registry.json` `starworld-main.studioAuthKeyRef` remapped from `{env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN}` (UNSET) to `{env:ZENSTACK_STUDIO_AUTH_KEY}` (SET in .env/.env.local/.env.kiri/CodeNomad/.env). No `.env*` edits, no new secrets, no production code changes.

Alias determination (DEFINITIVE, not a guess): the bridge (post TASK-010) presents `--authorization = ZENSTACK_STUDIO_AUTH_KEY` to the Studio remote for starworld-main; the proxy starts `zenstack studio --studioAuthKey <key>` on 127.0.0.1:2311 and the bridge connects via `--proxy http://127.0.0.1:2311`; the bridge→proxy handshake (AC-3) requires both sides to use the SAME key; only `ZENSTACK_STUDIO_AUTH_KEY` is set anywhere; no second per-module key is stored. Therefore `ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN` is an alias (per-module naming convention) of `ZENSTACK_STUDIO_AUTH_KEY`. Remap is consistent with the TASK-010 bridge-side fix.

Verification: `start-proxies.sh` now PASSES the auth-var gate (line 66) that previously killed it ("ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN is unset — refusing to start starworld-main") and the DB-env gate (line 71), progressing to the downstream schema-path gate (line 74). This progression is positive proof the auth fix works. `jq -e . registry.json` → VALID JSON. Registry gates pass (6 modules, only starworld-main proxied, port 2311, noExecute, CLI 3.10.2).

Evidence: `CodeNomad/evidences/mcp-health/starworld-main/` (SUMMARY-011.md, config-diff-011-redacted.md, proxy-run-011.log, mcp-status-011-redacted.md) — all redacted, env var names only. Secret-exposure scan: CLEAN. `.env*` untouched and gitignored.

AC coverage:
- AC-1 (GET /mcp connected): BLOCKED — requires (a) auth-var fix [DONE this task], (b) proxy on 127.0.0.1:2311 [BLOCKED on separate start-proxies.sh defects — see Open Risks], (c) engine workspace reload of opencode.json [PMA/engine-owner action]. `/mcp` is 401 Basic-auth-gated (port 4188); not directly queryable by this subagent.
- AC-2 (no secrets committed): MET — only env var names in diff/logs/evidence; `.env*` untouched and gitignored; registry.json carries only `{env:NAME}` references.
- AC-3 (proxy running + handshake): BLOCKED on separate, newly discovered defects in `start-proxies.sh` (schema-path resolution + DB-env mapping). Auth-var prerequisite is fixed.

Newly discovered SEPARATE defects (escalated to infra_sme/technical_architect; NOT fixed — out of config-only scope, "do not guess"):
- Defect A (schema path): `docs/architecture/zenstack-studio-mcp.md` §2 states module dirs are "relative to `$HOME`" so `starworld/zenstack/schema.zmodel` → `/Users/alexshapiro/starworld/zenstack/schema.zmodel` (EXISTS). But `start-proxies.sh` computes `ROOT` = repo root (`/Users/alexshapiro/starworld`) and resolves `schema="$ROOT/$zmodel_ref"` → `/Users/alexshapiro/starworld/starworld/zenstack/schema.zmodel` (MISSING — double `starworld/`). Latent: S1 (TASK-2026-11-28-007) never reached this gate (auth gate fired first).
- Defect B (DB env): architecture doc §2 specifies `WITH_DB_URL → DATABASE_URL_UNPOOLED via with-db-url.sh`; `start-proxies.sh` maps to `DATABASE_URL` (Neon pooler) and does not call `with-db-url.sh`. `DATABASE_URL_UNPOOLED` is NOT set in any `.env`. Whether `zenstack studio` serves schema against the pooled URL is unverified (cannot test until Defect A is fixed).
- Both touch the signed-proxy supervisor (architect-owned invariants I-1..I-14). Per task constraints ("config/env only", "no production code changes", "if uncertain, escalate — do not guess"), escalated.

No commit made (PMA runs post-task sync + final commit).
