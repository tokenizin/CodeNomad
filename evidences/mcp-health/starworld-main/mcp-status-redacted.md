# TASK-2026-12-05-010 — starworld-main MCP /mcp status (redacted)
# Date: 2026-12-05
# Operator: dev_ops
# No secret values; only server names, statuses, and env var names.

## Baseline (from TASK-2026-12-05-009 diagnostics + TASK-2026-12-05-001 runtime validation)

GET /mcp for workspace mx94xppo (TokenizinAgency) reported 13 MCP servers:
  Connected (9): OpenZeppelinSolidityContracts, OpenZeppelinConfidentialContracts,
                 chrome-devtools, Tavily, Deepgram, browse, augment-context-engine,
                 redis-server, agent-skills
  Failed (4):    HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main
                 — all "Connection closed"

starworld-main failure root cause (TASK-009):
  - bridge.sh requires --authorization from ${ZENSTACK_MCP_STARWORLD_MAIN_CLAIM}
  - That env var was UNSET; opencode.json mapped the unset name to itself
  - bridge.sh build_args() exited 1 ("--authorization is required") → MCP child
    died on spawn → engine recorded "Connection closed"

## After fix (config-only, opencode.json mcp.starworld-main.environment)

Change applied:
  "ZENSTACK_MCP_STARWORLD_MAIN_CLAIM": "{env:ZENSTACK_STUDIO_AUTH_KEY}"
  (was: "{env:ZENSTACK_MCP_STARWORLD_MAIN_CLAIM}")

Bridge validation gate verified offline (see bridge-smoke-test.log):
  - bridge.sh --self-test → exit 0
  - bridge.sh starworld-main with mapped env → build_args passes, forwards
    non-empty --authorization (len 30) → exit 0 (intercepted npx)

## AC-1 status (GET /mcp connected) — PARTIAL / blocked on proxy side

Full "connected" status for starworld-main requires TWO conditions:
  1. Bridge env var mapping (DONE — this task): opencode resolves
     {env:ZENSTACK_STUDIO_AUTH_KEY} into ZENSTACK_MCP_STARWORLD_MAIN_CLAIM;
     bridge.sh gets past build_args. ✓
  2. Engine workspace reload of opencode.json (PMA / engine owner action):
     the running engine must re-read mcp.starworld-main.environment for the
     mapping to take effect at MCP child spawn. ✗ (pending workspace refresh)
  3. Local proxy on 127.0.0.1:2311 live (SEPARATE env-var mismatch):
     scripts/zenstack-studio-mcp/start-proxies.sh reads
     {env:ZENSTACK_STUDIO_AUTH_KEY_STARWORLD_MAIN} from registry.json — that
     var is UNSET (only ZENSTACK_STUDIO_AUTH_KEY is set). The proxy cannot
     start until that second mismatch is resolved. ✗ (out of scope, flagged)

This subagent cannot directly query the engine's GET /mcp HTTP endpoint.
After the PMA refreshes the engine workspace AND the proxy-side env-var
mismatch is resolved, GET /mcp should report starworld-main = connected.

## Redacted effective config (post-fix)

mcp.starworld-main:
  type: local
  command: ["bash", "scripts/zenstack-studio-mcp/bridge.sh", "starworld-main"]
  environment:
    ZENSTACK_STUDIO_REMOTE_URL:     "{env:ZENSTACK_STUDIO_REMOTE_URL}"
    ZENSTACK_MCP_STARWORLD_MAIN_CLAIM: "{env:ZENSTACK_STUDIO_AUTH_KEY}"   # ← mapped
  enabled: true
  description: Scope-C ZenStack Studio MCP (schema/check metadata only; no execute).
