---
id: TASK-2026-12-05-006
title: Implement T6 — picker unknown vs false rendering + agent plugin/MCP banner
complexity: standard
track: implementation
slice: ui
status: done
commit: 7b54f8fb0
assignee: developer
scr: SCR-2026-12-05-001
design: docs/features/model-picker/TECH_NOTES.md, docs/features/model-picker/UI_NOTES.md
origin: TASK-2026-12-05-005 (UI spec)
depends_on: TASK-2026-12-05-003 (T1-T3, 22eebbcab), TASK-2026-12-05-004 (T4-T5, 90873a3bf)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-001-model-picker-capability-source-reconciliation.md`
2. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/UI_NOTES.md` — authoritative UX spec for T6 (state matrix, tokens/classes, banner layout, i18n keys EN+ID).
3. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/TECH_NOTES.md` — §1.3, §2 Q4, §3.2 T6, §4.1 R6/R7.
4. `/Users/alexshapiro/starworld/CodeNomad/AGENTS.md` — square corners, token reuse, i18n, file-length.
5. Current UI: `packages/ui/src/components/model-selector.tsx` (~773 lines), `packages/ui/src/components/selector.css` (~487 lines), `packages/ui/src/lib/i18n/messages/<locale>/settings.ts`.

# Scope

Implement T6 per UI_NOTES:

## Capability icon rendering (unknown vs false vs supported)
- Rework `CapabilityIcons` per UI_NOTES §1: supported (`true`), explicitly unsupported (`false`), whole-row unknown (`capabilities === undefined`) visual states.
- Two-tier only (unknown row vs false flag) per architect + UX decision.
- Tooltips EN + ID; add i18n keys to all locales (EN + ID at minimum; other locales fall back).
- Square corners (`border-radius: 0`); reuse existing tokens/utilities; no new CSS variables unless needed.

## Agent plugin/MCP banner
- Add `AgentPluginMcpBanner` per UI_NOTES §2: one banner above model list, scoped to selected agent + workspace; "Agent X has N plugins and M/total MCP servers connected"; expand lists; failed servers displayed and linked to SCR-002.
- Banner reads agent/workspace state (plugins from `/config`, MCP from `/mcp`), NOT model state (AC-7). Refresh on provider fetch, not tight poll (R7).
- i18n EN + ID.

## File-length / extraction (UI_NOTES risk 1)
- Extract `capability-icons.tsx` and `agent-banner.tsx` into `packages/ui/src/components/model-selector/` subdirectory; split `selector.css` into a lean aggregator + scoped subfiles. Keep `model-selector.tsx` under ~800 lines and scoped CSS files ~150 lines.

# Out of scope (later tasks)

- T7 full QA suite + AC-11 live probe, T8 docs/codemap/stale annotation. Do NOT implement those here. Do NOT edit `packages/ui/src/stores/session-models.ts`. Do NOT implement SCR-002 MCP fixes.

# Acceptance criteria (traceable to SCR)

- **AC-3** — Picker distinguishes `unknown` (whole-row undefined) vs `false` (explicitly unsupported) vs `true` in display and model object. (T6 + test)
- **AC-7** — Picker/banner do not imply plugin or MCP availability per model; plugin/MCP shown as global/agent-scoped banner. (T6 + test)
- **AC-10 (partial)** — Unit tests for capability icon states and banner rendering pass at 100%.

# Constraints

- 100% automated test pass rate. No failing/skipped tests.
- Use `edit` for existing files; `write` for new files only.
- Do not commit. PMA orchestrates post-task sync (tech_lead review) + final commit.
- Run `npm run typecheck --workspace @neuralnomads/codenomad` + `@codenomad/ui`; `npm run build --workspace @neuralnomads/codenomad`.
- Do not stage `packages/ui/src/stores/session-models.ts` or `docs/scrs/SCR-2026-12-05-002-*`.
- Screenshots required for UI changes (evidences/screenshots/).

# Evidence packet

Produce under `evidences/model-picker-capability-source-reconciliation/` (append):
- `SUMMARY.md` — update with T6 + AC-3/AC-7/AC-10 mapping.
- `logs/` — typecheck, build, test output.
- `screenshots/` — picker unknown/false/supported states + banner collapsed/expanded.

# Definition of done

- T6 implemented; typecheck + build + tests pass 100%; evidence with screenshots; no commit yet; report handed to PMA.

# Post Implementation Task Updates

## developer: Post Implementation Expectations

- `CapabilityIcons` extracted to `packages/ui/src/components/model-selector/capability-icons.tsx`; renders three states: supported (coloured, hover opacity ramp), unsupported (greyed + diagonal slash via `::after`), whole-row unknown (muted chip — never `null`).
- `AgentPluginMcpBanner` extracted to `packages/ui/src/components/model-selector/agent-banner.tsx`; pure presentational, props `{ agentName, plugins, mcpServers, onSuppressClose }`; collapsed summary + expandable plugin/MCP sublists + SCR-002 annotation; `aria-expanded`/`aria-controls`; chevron rotation with `prefers-reduced-motion` guard.
- `selector.css` split from 487-line monolith into lean aggregator + 7 subfiles under `styles/components/selector/`; two new style files (`capability-icons.css`, `agent-banner.css`); all new elements `border-radius: 0` (square per AGENTS.md); tokens only, no new CSS variables.
- 20 new i18n keys (4 capability + 16 banner) added to all 10 locale files (en/id/es/fr/de/ne/ru/ja/he/zh-Hans).
- 3 new pure helpers + 20 new unit tests in `lib/model-sync/` (`capability-state`, `mcp-status`, `agent-banner-summary`); full suite 106/106 pass.
- `instance-service-status.tsx` refactored to import shared `parseMcpStatus` (DRY).
- `model-selector.tsx` wired: banner at top of popover, metadata refreshed on provider fetch (R7, no tight poll), `preventListboxPress` widened to accept `KeyboardEvent`.
- Typecheck (UI + server) exit 0; build exit 0; no commits made.
- Live screenshots show the banner rendering real data (7 plugins, 6/11 MCP connected, 5 failed); capability icon states proven via standalone HTML + unit tests. Full picker screenshots deferred to T7 (running server predates T5, `/api/local-engine/providers` returns 404).
