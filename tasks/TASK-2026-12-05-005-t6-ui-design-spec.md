---
id: TASK-2026-12-05-005
title: T6 UI design spec — picker unknown vs false rendering + agent plugin/MCP banner
complexity: tiny
track: spec
slice: ui
status: done
assignee: ui_ux_designer
scr: SCR-2026-12-05-001
design: docs/features/model-picker/TECH_NOTES.md
origin: TASK-2026-12-05-004 (T4-T5 committed as 90873a3bf)
created: 2026-12-05
---

# Source of truth

Read in full before starting:

1. `/Users/alexshapiro/starworld/CodeNomad/docs/scrs/SCR-2026-12-05-001-model-picker-capability-source-reconciliation.md`
2. `/Users/alexshapiro/starworld/CodeNomad/docs/features/model-picker/TECH_NOTES.md` — §1.3 (unknown vs false representation), §2 Q4 (agent plugin/MCP banner), §3.2 T6, §4.1 R6/R7.
3. `/Users/alexshapiro/starworld/CodeNomad/AGENTS.md` — styling: square corners, reuse tokens/utilities, i18n, file-length.
4. Current picker UI: search `packages/ui/src/components` for model picker / model row / capability icons. Read the relevant component(s) fully.

# Scope

Produce a concise **visual + interaction spec** (no code changes) for T6, to be handed to the developer. Two deliverables:

## Deliverable 1 — Capability icon rendering: `unknown` vs `false`
- Define the visual treatment for three states per capability flag (tools, reasoning, image, video, audio, cloud):
  - **supported** (`true`): current positive icon.
  - **explicitly unsupported** (`false`): distinct "not supported" treatment (e.g. greyed slashed icon) — must be visually different from unknown.
  - **unknown** (`Model.capabilities === undefined`, whole-row unknown): muted "capability data unavailable" state, no green/red icons.
- Per TECH_NOTES §1.3, two tiers only (unknown row vs false flag) is the architect recommendation; confirm or propose three-tier with rationale.
- Specify hover/tooltip copy (EN + ID) for each state; respect i18n rules (no hardcoded strings; add keys to `packages/ui/src/lib/i18n/messages/<locale>/`).
- Square corners; reuse existing tokens/utilities; no new CSS variables unless needed.

## Deliverable 2 — Agent plugin/MCP banner
- One banner above the model list, scoped to selected agent + current workspace: "Agent *X* has *N* plugins and *M/total* MCP servers connected."
- Clicking expands lists (plugins; MCP servers with connected/failed status).
- Banner is informational only; refresh on provider fetch, not tight poll. Link failed servers to SCR-002 (separate).
- Banner reads agent/workspace state, not model state (AC-7). i18n EN + ID.

# Acceptance criteria

- AC-1: Spec defines unknown vs false vs supported visual treatment + tooltips (EN/ID).
- AC-2: Spec defines agent plugin/MCP banner layout, content, expand behavior, failed-server display,- AC-3: Spec respects AGENTS.md styling/i18n rules.
- AC-4: No code changes; output is text/spec only (may write to `docs/features/model-picker/UI_NOTES.md`).

# Definition of done

- Spec handed to PMA; developer implements in the next task.

# Post Task Updates

## ui_ux_designer: Post Implementation Expectations

- Visual + interaction spec written to `docs/features/model-picker/UI_NOTES.md` (only file edit).
- Two-tier capability rendering confirmed (unknown row vs false flag); three-tier rejected with rationale (YAGNI; per-flag provenance plumbing not justified for a picker icon).
- State matrix defined: supported (colored icon, unchanged) / explicitly unsupported (greyed + diagonal slash, `--text-muted` + `--status-error`) / whole-row unknown (single muted "Capability data unavailable" chip, no per-flag icons).
- Agent plugin/MCP banner spec: collapsed summary + expandable panel with plugins list and MCP servers (connected ✓ green / failed ✗ red), failed-server SCR-002 annotation as static text, collapsed-by-default at top of popover, reads agent/workspace state only (AC-7), refreshes on provider fetch (no tight poll, R7).
- i18n keys provided for EN + ID (capability tooltips, unknown chip, banner summary/sublists/empty states); developer must mirror to es/fr/de/ne/ru.
- Styling compliance: square corners (`border-radius: 0`) for all new elements, token reuse (`--text-muted`, `--surface-muted`, `--border-muted`, `--status-error`, `--status-success`), no new CSS variables, capability colors reused from `CAPABILITY_META`.
- Implementation handoff notes flag: `model-selector.tsx` (773 lines) and `selector.css` (487 lines) should be split during the dev task to stay within file-length guidance; recommend extracting `capability-icons.tsx` and `agent-banner.tsx` under `packages/ui/src/components/model-selector/`.
