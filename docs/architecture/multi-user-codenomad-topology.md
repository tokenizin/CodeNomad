# CodeNomad + NomadWorks — Multi-User Plugin & MCP Topology

> **Verified from source + live config, 2027-01-02.** Mac Studio host `Ilias-Mac-Studio-3`.
> Covers: CodeNomad server silos, OpenCode engine spawning, the 3-layer config merge,
> plugin injection, MCP enforcement surface, and per-user home-directory isolation.

---

## Architecture Diagram

```mermaid
flowchart TB
    subgraph BROWSERS["Browsers"]
        UI1["CodeNomad UI (SolidJS)<br/>codenomad.tokenizin.com"]
        UI2["CodeNomad UI (SolidJS)<br/>codenomad-stas.tokenizin.com"]
        UI3["Prestix silo UI<br/>codenomad.prestix.vip<br/>(Cloudflare Access OTP)"]
    end

    subgraph TUNNEL["Cloudflare Tunnel (one native cloudflared connector)"]
        CF["cloudflared<br/>ingress from sync-tunnel-ingress.sh"]
    end

    subgraph HOST["Ilias-Mac-Studio-3 — multi-user host"]

        subgraph SERVERS["CodeNomad servers (one per silo)"]
            CN1["CodeNomad server :9940<br/>LaunchAgent com.tokenizin.codenomad-server<br/>auth: StarGuard JWT + password<br/>user: alexshapiro<br/>PREWARM=true, registry: workspaces.yaml"]
            CN2["CodeNomad server :9905<br/>LaunchDaemon com.tokenizin.codenomad.stas<br/>auth: password (codenomad_session_stas)<br/>user: stas, skin: matriza<br/>workspace-root: /Users/stas/Projects"]
            CN3["CodeNomad server :9910<br/>LaunchDaemon com.tokenizin.codenomad-prestix<br/>auth: Cloudflare Access"]
        end

        subgraph STORES["Per-user persisted state"]
            REG1["~alexshapiro/.config/codenomad/<br/>workspaces.yaml (durable registry — TASK-2027-01-01-001)<br/>config.yaml / state.yaml<br/>instances/*.json (session history)"]
            REG2["~stas/.config/codenomad/config.yaml"]
        end

        subgraph ENGINES["OpenCode engines (spawned children, one per workspace)"]
            OC1["opencode serve --port 0<br/>cwd: workspace folder<br/>env: OPENCODE_CONFIG_CONTENT<br/>+ CODENOMAD_INSTANCE_ID<br/>+ per-instance basic auth"]
            OC2["opencode serve --port 0<br/>user stas"]
        end

        subgraph CFG["Config layers (merged at workspace create)"]
            L1["Layer 1: user env<br/>OPENCODE_CONFIG_CONTENT"]
            L2["Layer 2: tunnel profile<br/>.opencode/profiles/tunnel.json<br/>mcp: HyperAgent enabled, lsp: false<br/>plugin: codenomad.ts + roster.mjs"]
            L3["Layer 3: global opencode.json<br/>~/.config/opencode/opencode.json<br/>(symlink to /Users/Shared/opencode/config)<br/>plugin: nomadworks + morph + hindsight<br/>+ i-have-adhd + understand-anything + roster<br/>mcp: starworld-main, HyperAgent, OZ,<br/>chrome-devtools, Obsidian, Tavily, Deepgram<br/>agent: 45 (alex) / 81 (stas)"]
            MERGE["mergeOpencodeConfigLayers<br/>deep-merge L1+L2+L3<br/>then buildOpencodeConfigContent<br/>APPENDS codenomad.ts plugin URL<br/>(MERGE+APPEND — parent plugins retained)"]
        end

        subgraph PLUGINS["Plugins loaded inside each OpenCode engine"]
            P1["codenomad.ts plugin<br/>hooks: chat.message (system prompt),<br/>event (ping/pong, voiceMode),<br/>tool (background procs, stop_voice_mode),<br/>permission.ask + tool.execute.before<br/>(Jev tool-gate observation)"]
            P2["@neuralnomads/nomadworks<br/>25-agent SDLC collective<br/>(PMA, BA, tech_lead, developer, qa...)"]
            P3["roster.mjs / i-have-adhd.mjs /<br/>understand-anything.mjs / morph / hindsight"]
        end

        subgraph MCP["MCP servers (global mcp block — per-agent mcp arrays are INERT in OpenCode 1.18.20)"]
            M1["starworld-main (ZenStack proxy)"]
            M2["HyperAgent / chrome-devtools"]
            M3["ObsidianKnowledge / Brand3dObsidian"]
            M4["OpenZeppelin contracts x2"]
            M5["Tavily / Deepgram / agent-skills"]
        end

        OLLAMA["Ollama :11434<br/>shared local models"]
    end

    UI1 -->|"HTTPS"| CF
    UI2 -->|"HTTPS"| CF
    UI3 -->|"HTTPS + Access"| CF
    CF --> CN1
    CF --> CN2
    CF --> CN3

    CN1 -->|"GET /api/workspaces<br/>reloads registry at boot"| REG1
    CN2 --> REG2
    CN1 -->|"spawns per workspace<br/>/workspaces/:id/instance proxy<br/>to engine port"| OC1
    CN2 --> OC2
    CN1 -->|"reads + writes on<br/>create/delete/status change"| REG1

    L1 --> MERGE
    L2 --> MERGE
    L3 --> MERGE
    MERGE -->|"OPENCODE_CONFIG_CONTENT<br/>env var"| OC1

    OC1 --> P1
    OC1 --> P2
    OC1 --> P3
    OC1 --> MCP

    P1 -->|"plugin to server callbacks<br/>with per-instance basic auth<br/>(/workspaces/:id/plugin/*)"| CN1
    P2 -->|"routes work through<br/>product_manager"| P2
    MCP -->|"tool calls during<br/>agent sessions"| OC1
    OC1 --> OLLAMA

    UI1 -.->|"SSE /api/events<br/>workspace.created etc."| CN1
```

---

## How the Pieces Actually Fit

### 1. Config is a 3-layer merge, done at workspace create

`packages/server/src/workspaces/manager.ts:292` builds each workspace's
`OPENCODE_CONFIG_CONTENT` env var by deep-merging, in order:

1. **User env config** (`OPENCODE_CONFIG_CONTENT` from the server process env or
   per-instance `environmentVariables` settings)
2. **Tunnel profile** (`.opencode/profiles/tunnel.json` — enables HyperAgent MCP,
   disables LSP, declares `codenomad.ts` + `roster.mjs` plugins)
3. **Global `opencode.json`** (`~/.config/opencode/opencode.json`, a symlink into
   `/Users/Shared/opencode/config/` — the big one with all agents and MCP servers)

Then `buildOpencodeConfigContent` (`packages/server/src/opencode-plugin.ts:77`)
**appends** the `codenomad.ts` plugin URL to `plugin[]`. It never replaces existing
entries — that is the MERGE+APPEND contract proven by `opencode-plugin.test.ts`.
The UI's **Plugins** panel reads this merged config back via `client.config.get()`
and `extractConfiguredPlugins()`.

### 2. The `codenomad.ts` plugin is the engine↔server bridge

It runs inside every spawned OpenCode child
(`packages/opencode-plugin/plugin/codenomad.ts`) and hooks five points:

| Hook | Purpose |
|------|---------|
| `chat.message` | Injects the CodeNomad system prompt |
| `event` | ping/pong liveness + voice-mode toggles from the server |
| `tool` | Background-process tools + `stop_voice_mode` |
| `permission.ask` | Jev tool-gate observation |
| `tool.execute.before` | Jev tool-gate observation (cannot block) |

It calls back to the CodeNomad server over `/workspaces/:id/plugin/*`, authenticated
with **per-instance basic auth** — the only request path that accepts plugin
credentials instead of a human session cookie
(`packages/server/src/server/http-server.ts:368`).

### 3. NomadWorks is a plugin, not a sidecar

`@neuralnomads/nomadworks` loads from the global `opencode.json` `plugin[]` list and
registers the **25-agent SDLC collective** (PMA, BA, tech_lead, developer, QA,
workflow_runner, ...). Agent routing goes through `product_manager`.

Per-user divergence: alex's config declares **45 agents**, stas's declares **81**.

### 4. MCP is global-block only

The `mcp` block in `opencode.json` (`starworld-main`, HyperAgent, OpenZeppelin
contracts x2, chrome-devtools, ObsidianKnowledge, Brand3dObsidian, Tavily, Deepgram,
agent-skills) is the **only enforcement surface**.

> **Gotcha:** per-agent `mcp` arrays are **inert in OpenCode 1.18.20** — the V1
> config schema has no `mcp` field at agent scope. "Enable MCP for agent X" is not
> a per-agent lever; enforcement is the global `mcp` block + `permission` keys.

The tunnel profile separately enables HyperAgent and disables LSP for tunnel-run
engines.

### 5. Multi-user isolation

Three servers, three silos, one machine:

| Silo | Port | Supervisor | Auth | User |
|------|------|------------|------|------|
| tokenizin | `:9940` | LaunchAgent `com.tokenizin.codenomad-server` | StarGuard JWT + password | alexshapiro |
| stas | `:9905` | LaunchDaemon `com.tokenizin.codenomad.stas` | password (`codenomad_session_stas`), skin `matriza` | stas (`HOME=/Users/stas`) |
| prestix | `:9910` | LaunchDaemon `com.tokenizin.codenomad-prestix` | Cloudflare Access OTP | — |

Each server spawns its own OpenCode children under its own user's home. stas's
`opencode.json` is a **real file** at `/Users/stas/.config/opencode/opencode.json` —
not a symlink — which is why the model-sync sibling-user glob
(`packages/server/src/model-sync/opencode-config.ts:59`) exists: it discovers real
per-user configs that symlink dedup would miss. Those paths are intentionally
un-writable from alex's process (the EACCES is expected — TASK-2027-01-01-002
downgraded that log from WARN to DEBUG so it stopped spamming every sync cycle).

### 6. The durable workspace registry closes the loop

`~/.config/codenomad/workspaces.yaml` (written on first `create()`, reloaded at
boot by `packages/server/src/workspaces/registry.ts`) is what makes
`GET /api/workspaces` non-empty after a restart — the top-left arrow in the diagram.

Two independent levers:

- **`workspaces.yaml` registry** = *visibility* lever (workspaces survive restarts)
- **`CODENOMAD_PREWARM_WORKSPACE=true`** = *launch* lever (pre-warms the default
  workspace folder at boot; set in the launchd plist)

Before TASK-2027-01-01-001 the registry did not exist and pre-warm was disabled in
the plist, so every restart produced a blank UI with "Select agent..." /
"Model: None" and a perpetual "Loading LSP servers…".

---

## Source References

| Concern | File |
|---------|------|
| Config merge | `packages/server/src/workspaces/manager.ts:292` |
| Plugin injection (MERGE+APPEND) | `packages/server/src/opencode-plugin.ts:77` |
| Engine plugin (bridge) | `packages/opencode-plugin/plugin/codenomad.ts` |
| Plugin auth path | `packages/server/src/server/http-server.ts:368` |
| Durable registry | `packages/server/src/workspaces/registry.ts` |
| Sibling-user config glob | `packages/server/src/model-sync/opencode-config.ts:59` |
| No-workspace UI state | `packages/ui/src/components/instance-service-status-state.ts` |
| Tunnel profile | `.opencode/profiles/tunnel.json` (starworld repo) |
| Global config | `~/.config/opencode/opencode.json` → `/Users/Shared/opencode/config/opencode.json` |

**Task:** TASK-2027-01-01-001 (+ subtasks -002, -003) — commits `da4f02d5c`,
`ef1180404`, `6069b6350` on branch `starwarp`.