# TASK-2026-12-05-011 — /mcp status (redacted)
# Date: 2026-12-05 | Operator: dev_ops
# No secret values; only server names, statuses, ports, env var names.

## Baseline (from TASK-2026-12-05-009 / TASK-2026-12-05-001, carried forward)
GET /mcp for workspace mx94xppo (TokenizinAgency) — 13 MCP servers:
  Connected (9): OpenZeppelinSolidityContracts, OpenZeppelinConfidentialContracts,
                 chrome-devtools, Tavily, Deepgram, browse, augment-context-engine,
                 redis-server, agent-skills
  Failed (4):    HyperAgent, ObsidianKnowledgeMCP, Brand3dObsidianMCP, starworld-main
                 — all "Connection closed"

starworld-main has TWO sides that must both be fixed for "connected":
  1. Bridge env var mapping (TASK-2026-12-05-010 — DONE):
     opencode.json mcp.starworld-main.environment.ZENSTACK_MCP_STARWORLD_MAIN_CLAIM
     -> {env:ZENSTACK_STUDIO_AUTH_KEY}
  2. Proxy auth env var (TASK-2026-12-05-011 — DONE, this task):
     registry.json starworld-main.studioAuthKeyRef
     -> {env:ZENSTACK_STUDIO_AUTH_KEY}

## /mcp endpoint observation (this task)
opencode serve is running:
  - 127.0.0.1:4188  (alexshapiro; /opt/homebrew/bin/opencode serve --print-logs)
  - 127.0.0.1:9899  (iliashapiro; .opencode/bin/opencode serve)
GET http://127.0.0.1:4188/mcp  -> HTTP/1.1 401 Unauthorized
  www-authenticate: Basic realm="Secure Area"
  (endpoint is Basic-auth-gated; not directly queryable by this subagent without credentials,
   consistent with TASK-010's note. /mcp re-query is a PMA/engine-owner action after reload.)

## AC-1 (GET /mcp connected) — BLOCKED (not on the auth var; on downstream items)
Full "connected" requires ALL of:
  (a) Bridge env mapping            — DONE (TASK-010)
  (b) Proxy auth env var            — DONE (TASK-011, this task)
  (c) Proxy on 127.0.0.1:2311 live  — BLOCKED on separate start-proxies.sh schema-path
                                       defect (Defect A) + DB-env defect (Defect B);
                                       escalated to infra_sme/technical_architect
  (d) Engine workspace reload of opencode.json — PMA / engine-owner action
Once (c) and (d) are done, GET /mcp should report starworld-main = connected.

## Redacted effective config (post TASK-010 + TASK-011)

opencode.json mcp.starworld-main:
  type: local
  command: ["bash", "scripts/zenstack-studio-mcp/bridge.sh", "starworld-main"]
  environment:
    ZENSTACK_STUDIO_REMOTE_URL:          "{env:ZENSTACK_STUDIO_REMOTE_URL}"
    ZENSTACK_MCP_STARWORLD_MAIN_CLAIM:   "{env:ZENSTACK_STUDIO_AUTH_KEY}"   # TASK-010
  enabled: true

registry.json starworld-main:
  port: 2311, proxy: true, signed: true, execute: false, tools: ["schema","check"]
  studioAuthKeyRef: "{env:ZENSTACK_STUDIO_AUTH_KEY}"   # TASK-011 (this task)
  dbEnv: "WITH_DB_URL"
