# AGENT NOTES

## Bun WebSocket Gotcha (Critical)

Bun's native `WebSocket` constructor does **not** pass custom `headers` to the server. This silently drops `Authorization` headers, causing OpenAI (and any header-requiring WebSocket API) to reject connections with auth errors.

**Rule:** When making outbound WebSocket connections that require custom headers (e.g., OpenAI Realtime API), always use the `ws` npm package instead of Bun's native WebSocket:

```typescript
// ❌ BROKEN under Bun — headers silently dropped
const ws = new WebSocket(url, protocols, { headers: { Authorization: `Bearer ${key}` } })

// ✅ CORRECT — use the ws package
import WebSocket from "ws"
const ws = new WebSocket(url, protocols, { headers: { Authorization: `Bearer ${key}` } })
```

The `ws` package is already a dependency. Server-side WebSocket *servers* (`WebSocketServer`) work fine with Bun — this only affects outbound client connections with custom headers.

## Styling Guidelines
- Reuse the existing token & utility layers before introducing new CSS variables or custom properties. Extend `src/styles/tokens.css` / `src/styles/utilities.css` if a shared pattern is needed.
- Keep aggregate entry files (e.g., `src/styles/controls.css`, `messaging.css`, `panels.css`) lean—they should only `@import` feature-specific subfiles located inside `src/styles/{components|messaging|panels}`.
- When adding new component styles, place them beside their peers in the scoped subdirectory (e.g., `src/styles/messaging/new-part.css`) and import them from the corresponding aggregator file.
- Prefer smaller, focused style files (≈150 lines or less) over large monoliths. Split by component or feature area if a file grows beyond that size.
- Co-locate reusable UI patterns (buttons, selectors, dropdowns, etc.) under `src/styles/components/` and avoid redefining the same utility classes elsewhere.
- Never use rounded corners in UI styling; keep corners square unless the user explicitly requests otherwise for a specific change.
- Document any new styling conventions or directory additions in this file so future changes remain consistent.
- Per-instance skins live in `src/styles/skins/<name>.css` and apply only under `html[data-skin="<name>"]`, by redefining the `--sw-*` brand variables of `tokens-starworld.css` (as the Prestix silo does). The server sets `data-skin` from `CODENOMAD_UI_SKIN`; add new names to `UI_SKINS` in both `packages/server/src/server/ui-skin.ts` and `packages/ui/src/lib/ui-skin.ts`, and the sign-in page parts to `packages/server/src/server/routes/auth-pages/skins/<name>.{head,brand}.html`.

## Coding Principles
- Favor KISS by keeping modules narrowly scoped and limiting public APIs to what callers actually need.
- Uphold DRY: share helpers via dedicated modules before copy/pasting logic across stores, components, or scripts.
- Enforce single responsibility; split large files when concerns diverge (state, actions, API, events, etc.).
- Prefer composable primitives (signals, hooks, utilities) over deep inheritance or implicit global state.
- When adding platform integrations (SSE, IPC, SDK), isolate them in thin adapters that surface typed events/actions.

## Multi-Language Support (i18n)

The UI uses a small custom i18n layer (no ICU/messageformat). When building features, never hardcode user-visible strings.

- **Runtime API:** use `useI18n()` in components (`const { t } = useI18n();`) and `tGlobal(...)` in stores/non-component code.
  - Implementation: `packages/ui/src/lib/i18n/index.tsx`
- **Where messages live:** `packages/ui/src/lib/i18n/messages/<locale>/` as TypeScript objects (`"flat.dot.keys": "string"`).
  - Each locale has an `index.ts` that merges message parts; duplicate keys throw at build time.
  - Merge helper: `packages/ui/src/lib/i18n/messages/merge.ts`
- **Adding a new string:** add it to the appropriate `.../messages/en/*.ts` part file, then add the same key to each other locale’s corresponding file.
  - Missing translations fall back to English (and finally to the key), so gaps can be easy to miss.
- **Interpolation:** placeholders are simple `{name}` replacements (word characters only). Avoid placeholders like `{file-name}`.
- **Pluralization:** handle manually via separate keys like `something.one` / `something.other` and choose in code.
- **Adding a new language:** add a new `messages/<locale>/` folder + `index.ts`, register it in `packages/ui/src/lib/i18n/index.tsx`, and add it to the language picker in `packages/ui/src/components/folder-selection-view.tsx`.
- **Locale persistence:** the selected locale is stored in app preferences (`locale`) and persisted via the server config (default `~/.config/codenomad/config.json`).
- **Avoid English-only paths:** do not import `enMessages` directly in feature code; always go through `t(...)` so locale changes apply.

## File Length Guidelines (Highlight Only)

We track file size as a refactoring signal. When you touch or create files, highlight oversized files so the team can plan refactors when time permits.

- Source files: warn after ~500 lines; target limit ~800 lines
- Test files: highlight after ~1000 lines

Behavior for agents:
- Do not refactor solely to satisfy these thresholds.
- When a change touches a file that exceeds the warning/limit, mention it in your final response and include the file path and approximate line count.
- When creating new files, aim to stay under the thresholds unless there's a clear reason.

## Server Tests

- Run them with `npm test` in `packages/server`, or pass `--isolate` to `bun test`. Without it all files share one process, and `mock.module` or `fetch` mocks from one file break others.
- Modules that read `process.env` at load need the env set before a dynamic `await import(...)`: static imports are hoisted above the assignments. `mock.module` factories must then list every export the loaded code imports.
- Tests must not write to the repo's `tasks/`; work in a temp directory.

## Tooling Preferences
- Use the `edit` tool for modifying existing files; prefer it over other editing methods.
- Use the `write` tool only when creating new files from scratch.

## Commit Message Guidelines
- When creating commits, use detailed commit messages: a concise conventional-style subject followed by body paragraphs that explain the user-visible behavior change, the implementation approach, important edge cases or platform considerations, and the verification or test coverage added.
- Prefer messages that explain why the change exists and how regressions are prevented, not just a list of touched files.

## Sidecar Creation

When creating a new sidecar service, follow the `starworld-sidecar-creation` skill. Key rules:

1. **Directory**: `scripts/<sidecar-name>/{routes,plugins,lib,__tests__}`
2. **Server**: `node:http` createServer, route table, default-export handlers
3. **Registration**: Add to `CodeNomad/packages/server/src/sidecars/defaults.ts` (auto-registers on boot)
4. **Tunnel**: Add ingress to `scripts/sync-tunnel-ingress.sh` + DNS CNAME
5. **LaunchAgent**: Create plist for auto-start

Quick reference:
- Server port env: `<SIDECAR>_PORT`
- Tunnel hostname: `<sidecar>.tokenizin.com`
- Verify: `curl -s http://localhost:<PORT>/health`

## Learned User Preferences

- Settings dialog opens at full viewport width on desktop, is draggable and resizable, and resets to full width each time it opens; at ≤640px it stays a fixed full-screen layout only.
- OpenCode landing and empty-session page bodies should use the full page width, not a narrow centered column.
- Ultron should be the default voice engine with legacy engines kept in the fallback chain; expose engine selection and live status in the voice UI.
- Destructive actions triggered from voice (git push, deploy, etc.) require explicit approval through the shared voice-tool-guard on every entry point.
- New voice, channel-monitor, and Ultron HUD surfaces should use Tokenizin `--sw-*` tokens (`tokens-starworld.css`, `STARWORLD_BRAND_GUIDE.md`): square corners on dense panels, rounded glass only for the voice orb and monitor cards.
- Sync Google provider model catalogs from the live API and downgrade or remove entries that routinely hang or timeout on direct API keys.

## Learned Workspace Facts

- Ultron sidecar listens on port 9978; CodeNomad reads `ULTRON_API_BASE` (default `http://127.0.0.1:9978`) and `ULTRON_API_KEY` from `~/starworld/.env` and must call Ultron server-side on loopback (public hostname can return phone-not-paired).
- Voice realtime uses WebSocket `/api/voice/session` in `tokidapp-voice-socket.ts` and `tokidapp-socket.ts`; target fallback chain is `ultron → openai → deepgram → local → browser`, overridable via `VOICE_FALLBACK_CHAIN` / `VOICE_DEFAULT_ENGINE`.
- Ultron has no duplex realtime API; the `ultron` engine is a server-side turn pipeline (VAD, STT, streamed chat, TTS) over the existing WS protocol while CodeNomad executes guarded workspace tools locally.
- Channel monitoring: collectors for Ultron (`/v1/ultron/monitor/*`) and `wa` (:9989), server routes under `/api/monitor/*`, workspace SSE `monitor.updated`, and notification category `channels`.
- Worktrees must load during local-engine hydrate even when OpenCode is down; local-engine runs use `getWorktreeDirectoryForSession` as cwd and can persist `worktreeSlug` without OpenCode.
- Channel monitor sources: `ultron`, `wa`, `codenomad` (local-engine sessions), `nomadworks` (task lanes via `listTasks`), `opencode` (per-workspace `/session` on each ready instance). wa data routes need the loopback-only read-only bearer `WA_MONITOR_TOKEN` (in `starworld/.env.local`, exported by `scripts/wa-sidecar-launchd-wrapper.sh`, enforced by `wa/src/monitor-token.ts`); without it the wa row says "auth required". Monitor layout is `styles/panels/monitor.css` (cards) + `monitor-layout.css` (3 columns above 960px, tabbed single pane below).
- Monitor overview (the default view; List is the other): `lib/monitor-overview.ts` turns the snapshot into channels, groups and sessions, and maps every status word to one of four states (`needsYou`, `stuck`, `working`, `quiet`). Add a new status word to `STATE_OF` there, or it counts as quiet. `components/monitor/monitor-overview.tsx` draws the levels and `monitor-blocks.tsx` the blocks; lists go by id, so a live update keeps the focus. Styles: `monitor-overview.css` and `monitor-blocks.css`.
- Monitor 3D view (a trial, desktop only, beside Overview and List): `lib/monitor-scene.ts` is the three.js scene, loaded on first use; `lib/monitor-slots.ts` gives each session a fixed place; `components/monitor/monitor-scene.tsx` puts the HTML names over it. Rules: parallel projection, one fixed angle, height and colour both mean the state, no text on the canvas, nothing drawn while nothing changes, flat blocks when WebGL is missing or lost. To drop the trial, delete those files (not `monitor-slots.ts`, whose `assignSlots` the highway uses), `monitor-scene.css`, the `3d` chip and the `solid` prop.
- Monitor tool steps: a thread lists each tool call in short (`MonitorStep`); its input and output are read only when a person opens it (`GET /api/monitor/conversations/step`), through `monitor/collectors/{opencode,codenomad}-thread.ts` and `monitor/steps.ts`. `monitor/activity.ts` watches OpenCode events and the local engine's `runBus`: it sends SSE `monitor.activity` (the conversation id only, at most once a second) so the page with that thread open reads it again, and it shows a session starting or stopping without waiting for the poll. A local run is saved only when it ends, so its thread comes from `runBus.live()` until then. UI: `components/monitor/monitor-steps.tsx`, `styles/panels/monitor-steps.css`.
- Mistro Control (a view of the channel monitor): `packages/server/src/control/` puts all work going on in one shape (`control/types.ts`, re-exported by `api-types.ts`), served by `GET /api/control/map` and read only while a page asks. `work-map.ts` is the pure part: stage (idea, planned, building, review, done), flags (`WorkFlag`) and overlaps. Rules: a session's stage comes from the files it changed and what git says of them, never from what an agent says; files come from edit tool calls, and open changes no session claims go to the one session running in that folder, else to a `git` row. Readers: `engine-sessions.ts` (OpenCode, local engine), `claude-code.ts` (`~/.claude/projects/*/*.jsonl`, read on from where it stopped), `cursor.ts` (open projects only, its chats are in a private database), `git-work.ts` (read-only, `--no-optional-locks`), `models.ts` (rate limiter queue, Ollama `/api/ps`). A new tool needs a reader that returns `ToolSession[]`, an entry in `WorkTool` and in `sources()`; a source that cannot be read says `unsupported`, it is never left out or made up. UI: `lib/highway.ts` (states, filters, places), `lib/highway-scene.ts` (3D), `components/control/`, `stores/control.ts`, `styles/panels/control*.css`, strings in `messages/<locale>/control.ts`.
- Mistro, the assistant of Mistro Control, is a role, not a voice engine: `control/index.ts` builds it, `assistant.ts` keeps its one conversation (in memory, typed and spoken together), `tools.ts` holds its five tools. Rules: it has no other tools, whatever engine speaks (`control/voice.ts` decides per session; `voice_start` with `role: "mistro"` turns it on); it never changes anything itself. `propose_status` only records a proposal, and `POST /api/control/proposals/:id`, sent by the page's Approve button, is the only way one is applied. Applying (`task-status.ts`) edits only the status lines of the task file, moves it to the folder of that state, refuses when the state changed meanwhile, and adds a line under "Status changes".
- Mistro's model (`control/brain.ts`): `MISTRO_BASE_URL` + `MISTRO_MODEL` (+ `MISTRO_API_KEY`) if set, then Ultron, then Ollama; nothing goes to a cloud model unless that server is named. Its voice uses only `MISTRO_ENGINES` (Ultron, then the local engine; `control/voice.ts`), never the usual chain, the browser's speech or the local engine's OpenAI step, whatever `VOICE_FALLBACK_CHAIN` or `VOICE_LOCAL_NO_CLOUD` say; never give a cloud engine its instructions or tools. The goal check (`control/goal.ts`) sends the goal, file names, evidence summary and last report, never file contents, and its verdict holds only until the work moves. `CONTROL_GOAL_CHECKS=true` runs it unasked, one piece of work per look.
- Control alerts: `control/watch.ts` looks every 2 minutes (`CONTROL_WATCH=false` turns it off). The first look is the baseline, and a finding counts once two looks in a row see it. They join the channel monitor's alerts with ids `control:<flag>:<work id>`; `stores/control-alerts.ts` shows them as toasts. A new `WorkFlag` needs: `STATE_OF` in `lib/highway.ts`, `ALERTS` in `watch.ts`, the marks list in `assistant.ts`, and the strings `control.flag.*`, `control.why.*` and `control.alert.*`. "Late" needs three finished tasks of the same `complexity` that state `completedAt`; file dates are never used for it.
- Mistro Control has three views of the same work (`control-pane.tsx`; the last one chosen is kept in `localStorage`): orchestra, highway, flat. Orchestra: `lib/orchestra/`. `score.ts` is the pure part (a piece of work is a player, its tool the instrument, its stage the line its note stands on; `partOf` gives each kind of trouble its own gesture) and `bow.ts` turns times into strokes; both are tested. `scene.ts` runs it, with `light.ts` (shaders and the table they read), `figures.ts`, `hall.ts`, `glow.ts`, `camera.ts` and `listen.ts` (sound, off until asked). Rules: a bow moves only for a real tool call, never to look alive; tools that cannot be read get an empty chair, never a player; nothing is drawn while nothing happens; reduced motion starts it still. It has its own perspective camera, so it does not use `scene-stage.ts`. Component: `components/control/control-orchestra.tsx`, styles `control-orchestra.css`.
- Strokes: `WorkItem.strokes` holds when a session used its tools in the last minute (`control/strokes.ts`), the times only, never what was done. A source that does not say leaves it out, which is not the same as an empty list. The page shows them 16 seconds late so none arrives after its moment; raise `BEHIND_S` in `scene.ts` if the map is read less often. A new `WorkTool` also needs an instrument in `INSTRUMENT_OF`.
- 3D views share `packages/ui/src/lib/scene-stage.ts` (camera, easing, picking, clean-up; draws only when something changed). Every 3D view needs a flat one with the same content for the keyboard, phones and browsers without WebGL.
- Agent inbox: `packages/server/src/local-engine/pending-asks.ts` records each permission or question a run is waiting on (opened from the run stream in `routes/local-engine.ts`, closed by the answer route or the end of the run, in memory only). The monitor snapshot carries it as `inbox` (`monitor/collectors/inbox.ts`) and the channel monitor shows it as the Inbox tab. Rows hold the kind and the time only, never the request text. The text is read when a person opens a row (`GET /api/monitor/requests?id=`) and answered with `POST /api/monitor/requests/answer`, both through `monitor/requests.ts`; the card is `components/monitor/monitor-request-card.tsx`, built on the session's own permission and question blocks. OpenCode requests come from `monitor/opencode-asks.ts`: the instance event stream opens and closes them at once (all worktrees), and each poll corrects it. OpenCode scopes `/session/status`, `/permission` and `/question` to one folder (`?directory=`), and keeps listing the requests of stopped runs, so a listed request counts only while its session is busy. Running or waiting sub-agents are listed with `parentId` and shown under their parent session.
- Co-developed Ultron stack lives in `openultron-voice` (monitor routes, HUD) and `openultron` (Kiri compose/deploy); brand source of truth is starworld `docs/product/STARWORLD_BRAND_GUIDE.md`.
- NomadWorks PMA preamble paths (`src/lib/nomadworks/capability-router.ts`, `scripts/nomadworks-delegation-preflight.ts`, `tasks/todo`, `tasks/current.md`) are StarWORLD-root relative and exist in `~/starworld`, not in this CodeNomad tree. From a CodeNomad cwd, run preflight as `cd ~/starworld && bun scripts/nomadworks-delegation-preflight.ts <agent-id>`. CodeNomad itself keeps flat `tasks/TASK-*.md` files; `~/starworld/CodeNomad` is a symlink to this checkout, so `{file:../../.nomadworks/...}` resolves to StarWORLD only when the config is opened through that symlink location. Interim note: `evidences/TASK-2026-12-23-005-reconcile-orchestration-preamble/DIVERGENCE.md`.
