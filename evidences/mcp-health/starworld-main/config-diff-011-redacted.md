# TASK-2026-12-05-011 — Config diff (redacted)
# Date: 2026-12-05
# Operator: dev_ops
# Only env var NAMES appear; all secret values redacted.

## File changed
/Users/alexshapiro/starworld/scripts/zenstack-studio-mcp/registry.json — module: starworld-main

## Isolated diff (only this task's change)

```diff
     {
       "name": "starworld-main",
       "registryDir": "starworld/zenstack",
       "zmodel": "schema.zmodel",
       "zmodelPath": "starworld/zenstack/schema.zmodel",
       "dbEnv": "WITH_DB_URL",
       "status": "live",
       "port": 2311,
       "bound": true,
       "proxy": true,
       "signed": true,
-      "studioAuthKeyRef": "{env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN}",
+      "studioAuthKeyRef": "{env:ZENSTACK_STUDIO_AUTH_KEY}",
       "tools": ["schema", "check"],
       "execute": false
     },
```

## What changed and why
- start-proxies.sh reads `studioAuthKeyRef` from registry.json, parses the {env:NAME} form,
  and resolves the value via bash indirect expansion (line 65: `key_value="${!key_var:-}"`).
  If empty, it fails closed (line 66: "$key_var is unset — refusing to start $name").
- The previous reference {env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN} resolved to UNSET
  (no such variable in any gitignored .env file; not in the runtime shell). Only
  ZENSTACK_STUDIO_AUTH_KEY is set.
- ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN is an alias (per-module naming convention) of
  ZENSTACK_STUDIO_AUTH_KEY — the single Studio auth key for starworld-main. The bridge side
  was already remapped to ZENSTACK_STUDIO_AUTH_KEY in TASK-2026-12-05-010; the proxy side
  must use the SAME key for the bridge->proxy handshake (AC-3) to succeed.
- Fix: remap studioAuthKeyRef to {env:ZENSTACK_STUDIO_AUTH_KEY}. Config-only; no new secret;
  no .env change; no production code change.

## Files NOT changed
- scripts/zenstack-studio-mcp/start-proxies.sh — untouched (separate schema-path/DB-env
  defects flagged as open risk / escalation, NOT in this task's config-only scope).
- scripts/zenstack-studio-mcp/bridge.sh — untouched.
- .env / .env.local / .env.kiri / CodeNomad/.env — untouched (gitignored; no secret edits).
- opencode.json — untouched (bridge-side fix was TASK-010).

## Validation
- jq -e . registry.json -> VALID JSON (exit 0).
- start-proxies.sh registry gates pass (6 modules, only starworld-main proxy:true, port 2311
  only, noExecute true, CLI 3.10.2 pinned).
- After fix: start-proxies.sh passes the auth-var gate (line 66) and the DB-env gate (line 71);
  it dies at the downstream schema-path gate (line 74) on a SEPARATE defect (see proxy-run-011.log).

## Secret exposure check
- grep of the diff for secret values: none. Only {env:NAME} references.
- No key value placed in argv/ps/evidence.
