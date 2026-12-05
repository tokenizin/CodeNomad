# TASK-2026-12-05-010 — Config diff (redacted)
# Date: 2026-12-05
# Operator: dev_ops
# Only env var NAMES appear; all secret values redacted.

## File changed
/Users/alexshapiro/starworld/opencode.json — block: mcp.starworld-main (lines ~30798-30803)

## Isolated diff (only this task's change; other working-tree changes are
## pre-existing and not touched by dev_ops)

```diff
     "starworld-main": {
       "type": "local",
       "command": [
         "bash",
         "scripts/zenstack-studio-mcp/bridge.sh",
         "starworld-main"
       ],
       "environment": {
         "ZENSTACK_STUDIO_REMOTE_URL": "{env:ZENSTACK_STUDIO_REMOTE_URL}",
-        "ZENSTACK_MCP_STARWORLD_MAIN_CLAIM": "{env:ZENSTACK_MCP_STARWORLD_MAIN_CLAIM}"
+        "ZENSTACK_MCP_STARWORLD_MAIN_CLAIM": "{env:ZENSTACK_STUDIO_AUTH_KEY}"
       },
       "enabled": true,
-      "description": "Scope-C ZenStack Studio MCP for starworld-main (schema/check metadata only; no execute)."
+      "description": "Scope-C ZenStack Studio MCP for starworld-main (schema/check metadata only; no execute). Auth claim is sourced from the existing ZENSTACK_STUDIO_AUTH_KEY env var (name-mapped here to the var bridge.sh reads); no separate secret is stored."
     },
```

## What changed and why
- The bridge script `scripts/zenstack-studio-mcp/bridge.sh` (line 54) reads
  `ZENSTACK_MCP_STARWORLD_MAIN_CLAIM` and passes it as `--authorization` to
  `@zenstackhq/studio-mcp-remote@1.2.0`.
- That env var was UNSET in all gitignored .env files; only
  `ZENSTACK_STUDIO_AUTH_KEY` was set (same credential class — Studio auth key).
- opencode.json previously mapped the unset name to itself
  (`{env:ZENSTACK_MCP_STARWORLD_MAIN_CLAIM}` → empty), so the MCP child died
  at the bridge validation gate ("--authorization is required", exit 1).
- Fix: map the existing, set var into the name the bridge reads. Config-only;
  no new secret; no .env change; no secret in any commit/log.

## Files NOT changed
- scripts/zenstack-studio-mcp/bridge.sh — untouched (it already reads the
  correct name; the config feeds it now).
- .env / .env.local / .env.kiri — untouched (gitignored; no secret edits).
- scripts/zenstack-studio-mcp/registry.json — untouched (proxy-side
  studioAuthKeyRef mismatch flagged as open risk, not in this task's scope).

## Secret exposure check
- grep of the diff for secret values: none. Only `{env:NAME}` references.
- Smoke test used a dummy non-empty claim; real key never placed in argv/ps.
