# TASK-2026-12-05-011 — starworld-main proxy auth env var (registry.json studioAuthKeyRef)
# Evidence index
# Date: 2026-12-05 | Operator: dev_ops | SCR-2026-12-05-002

## Files (TASK-011; TASK-010 files preserved alongside)
- `config-diff-011-redacted.md` — isolated redacted registry.json diff (env var names only)
- `proxy-run-011.log`          — start-proxies.sh run after auth fix: passes auth-var gate,
                                  dies at downstream schema-path gate (SEPARATE defect)
- `mcp-status-011-redacted.md`  — /mcp baseline + AC-1 dependency note + 401 observation

## Result
- Config-only fix applied to scripts/zenstack-studio-mcp/registry.json:
  starworld-main.studioAuthKeyRef remapped from
  {env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN} (UNSET) to
  {env:ZENSTACK_STUDIO_AUTH_KEY} (SET in .env/.env.local/.env.kiri/CodeNomad/.env).
- Alias determination: DEFINITIVE (not a guess).
  - Bridge (post TASK-010) presents --authorization = ZENSTACK_STUDIO_AUTH_KEY to the Studio
    remote for starworld-main.
  - Proxy (start-proxies.sh) starts `zenstack studio --studioAuthKey <key>` on 127.0.0.1:2311.
  - Bridge connects via --proxy http://127.0.0.1:2311. For the bridge->proxy handshake (AC-3)
    to succeed, BOTH sides must use the same key.
  - Only ZENSTACK_STUDIO_AUTH_KEY is set anywhere; no second per-module key is stored.
  - => ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN is an alias (per-module naming convention) of
     ZENSTACK_STUDIO_AUTH_KEY. Remap is the correct config-only fix, consistent with TASK-010.
- Verification: start-proxies.sh now PASSES the auth-var gate (line 66) that previously killed
  it ("ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN is unset — refusing to start starworld-main").
  The script progresses to the downstream schema-path gate (line 74), where it dies on a
  SEPARATE, pre-existing defect (see Open Risks). This progression is positive proof the auth
  fix works.

## AC coverage
- AC-1 (GET /mcp connected): BLOCKED — requires (a) auth var fix [DONE this task],
  (b) proxy on 127.0.0.1:2311 [BLOCKED on separate schema-path defect in start-proxies.sh],
  (c) engine workspace reload of opencode.json [PMA/engine-owner action].
  /mcp endpoint is 401 Basic-auth-gated (port 4188) — not directly queryable by this subagent.
- AC-2 (no secrets committed): MET — only env var names in diff/logs/evidence; .env* gitignored;
  no .env edits; registry.json carries only {env:NAME} references.
- AC-3 (proxy running + handshake): BLOCKED on separate schema-path/DB-env defects in
  start-proxies.sh (newly discovered, out of scope, escalated to infra_sme/technical_architect).
  Auth-var prerequisite is fixed.

## No commit made (PMA runs post-task sync + final commit).
