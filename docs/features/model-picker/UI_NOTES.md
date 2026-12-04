# UI_NOTES — Model picker `unknown` vs `false` rendering + agent plugin/MCP banner

**SCR:** `SCR-2026-12-05-001`
**Task:** `TASK-2026-12-05-005` (T6, ui slice, spec only — no code changes)
**Author:** ui_ux_designer
**Status:** Spec ready for developer handoff
**Authoritative source:** `docs/features/model-picker/TECH_NOTES.md` §1.3, §2 Q4, §3.2 T6
**Styling rules:** `AGENTS.md` — square corners, reuse tokens/utilities, i18n, file-length

All class names, tokens, and icon references below were verified against current source on 2026-12-05 (`packages/ui/src/components/model-selector.tsx`, `packages/ui/src/styles/components/selector.css`, `packages/ui/src/styles/tokens.css`, `packages/ui/src/components/settings/model-sync-capabilities.ts`).

---

## 1. Deliverable 1 — Capability icon rendering: `unknown` vs `false` vs `true`

### 1.1 Tiering decision — CONFIRM two-tier (per architect recommendation)

**Decision: two visual tiers only**, matching TECH_NOTES §1.3:

1. **Whole-row `unknown`** — `Model.capabilities === undefined` (neither engine nor cache spoke on any flag).
2. **Per-flag `false`** — `Model.capabilities.f === false` (explicit "not supported", including the default-merged `false` for flags left unset when at least one flag was set).

**Rationale for rejecting three-tier:** A third tier ("not known to be supported" vs "explicitly unsupported") would require per-flag provenance plumbing through `mergeCapabilities`, the `ModelCapabilities` type surface, the picker, the Model Status table, and persistence. The actionable user information in both `false` cases is identical — *this model will not provide capability X here*, so don't pick it if you need X. The only case where the user should withhold judgment entirely is whole-row `unknown`, which is already distinguishable via `capabilities === undefined`. This is YAGNI for a picker icon. Three-tier can be revisited if user research shows confusion; until then the merge helper stays boolean-only (TECH_NOTES I-5).

### 1.2 State matrix — visual treatment per capability flag

Capability inventory reuses `CAPABILITY_META` (`packages/ui/src/components/settings/model-sync-capabilities.ts`) so colors/icons/labels stay single-source. Current mapping: tools=`Cpu`/`--status-info`-ish, image=`Image`/green, video=`Video`/purple, reasoning=`Brain`/orange, audio=`Music`/pink, cloud=`Cloud`/cyan. **Do not redefine these in the picker.**

| State | Condition | Visual treatment | Token usage |
|-------|-----------|------------------|-------------|
| **Supported** | `caps.f === true` | Current positive icon, capability color, 70% opacity → 100% on hover. Unchanged from today. | `color: <cap color>`; `opacity: 0.7` → `1` on hover |
| **Explicitly unsupported** | `caps.f === false` | Same icon shape, **desaturated + greyed** + a **diagonal slash** overlay. Must read as "not available", not "unknown". | icon `color: var(--text-muted)`; `opacity: 0.45`; slash `color: var(--status-error)` at `opacity: 0.55` |
| **Whole-row unknown** | `caps === undefined` | **No per-flag icons at all.** Render a single muted "capability data unavailable" chip in place of the icon row. | `color: var(--text-muted)`; `background: var(--surface-muted)`; `border: 1px solid var(--border-muted)`; `border-radius: 0` (square) |

**Supported** keeps the existing treatment verbatim — no regression risk.

**Explicitly unsupported (`false`)** — primary approach (recommended): wrap the icon in a `position: relative` span and add a `::after` diagonal slash:

```css
.selector-cap-icon--unsupported {
  position: relative;
  color: var(--text-muted);
  opacity: 0.45;
}
.selector-cap-icon--unsupported::after {
  content: "";
  position: absolute;
  inset: 0;
  margin: auto;
  width: 120%;
  height: 1px;
  background: var(--status-error);
  opacity: 0.55;
  transform: rotate(-45deg);
  transform-origin: center;
}
```

Fallback (dev's discretion if CSS alignment is fiddly at 14px): overlay lucide `Ban` (`w-4 h-4`, `color: var(--status-error)`, `opacity: 0.55`) centered over the `w-3 h-3` cap icon via a relative container. Pick one, stay consistent across all six flags.

**Whole-row unknown** — single chip replacing the icon row:

```
[ℹ] Capability data unavailable
```

- Leading `Info` icon (lucide, already imported in `model-selector.tsx:4`), `w-3 h-3`, `color: var(--text-muted)`.
- Label `10px` (matches existing `.selector-option-description .bg-muted`), `color: var(--text-muted)`.
- `padding: 1px 6px`; `border-radius: 0` (square per AGENTS.md); `background: var(--surface-muted)`; `border: 1px solid var(--border-muted)`.
- One chip per row — never mix the unknown chip with per-flag icons on the same row (by construction: `caps === undefined` is all-or-nothing).

### 1.3 Component contract — `CapabilityIcons`

Current `CapabilityIcons` (`model-selector.tsx:56-79`) returns `null` when `!capabilities` and filters to only `true` flags — this is the defect (unknown and false render identically: nothing). New contract:

```
props: { capabilities?: ModelCapabilities }
- if capabilities === undefined → render the unknown chip (§1.2 row 3). Never null.
- else → iterate ALL six CAPABILITY_META entries; for each flag:
    true  → supported icon (§1.2 row 1)
    false → unsupported icon + slash (§1.2 row 2)
```

Partial capability rows (some `true`, some `false`) now show a mix of colored and greyed-slashed icons — this is correct and more informative than today's "only show the positives."

### 1.4 Tooltips (EN / ID) — via `title` + `aria-label`

Reuse `CAPABILITY_META.labelKey` (e.g. `settings.section.modelSync.capability.tools` → "Tools" / "Alat") for the capability noun, and add two template keys for the state suffix. Compose in code: `${t(cap.labelKey)} — ${t(stateKey)}` or interpolate `{cap}` into the state key.

| State | EN | ID |
|-------|----|----|
| Supported | `{cap} supported` | `{cap} didukung` |
| Unsupported | `{cap} not supported` | `{cap} tidak didukung` |
| Unknown chip (label) | `Capability data unavailable` | `Data kapabilitas tidak tersedia` |
| Unknown chip (title) | `Capability data unavailable for this model` | `Data kapabilitas untuk model ini tidak tersedia` |

Example rendered: "Tools supported" / "Alat didukung"; "Video not supported" / "Video tidak didukung".

### 1.5 Interaction & filter-bar notes

- The capability **filter toggle bar** (`.selector-capability-filters`) is unchanged. Existing filter logic (`model-selector.tsx:259-271`) already excludes unknown rows (`if (!caps) return false`) and false rows (`!caps.f` → `return false`). No logic change needed — verify behavior holds, do not regress.
- Hover affordance on per-flag icons stays as today (opacity ramp). The slash on `false` icons does not change on hover (it is a state marker, not interactive).
- Unknown chip is non-interactive (no hover state beyond cursor default).

### 1.6 i18n keys to add (EN + ID, then mirror to es/fr/de/ne/ru)

Add to `packages/ui/src/lib/i18n/messages/<locale>/settings.ts` alongside existing `modelSelector.*` keys. Per AGENTS.md, missing locales fall back to EN but gaps are easy to miss — the developer must add the keys to **all** locale files, not just EN/ID. EN + ID copy here:

**EN:**
```
"modelSelector.capability.supported": "{cap} supported",
"modelSelector.capability.unsupported": "{cap} not supported",
"modelSelector.capability.unknown.label": "Capability data unavailable",
"modelSelector.capability.unknown.title": "Capability data unavailable for this model",
```

**ID:**
```
"modelSelector.capability.supported": "{cap} didukung",
"modelSelector.capability.unsupported": "{cap} tidak didukung",
"modelSelector.capability.unknown.label": "Data kapabilitas tidak tersedia",
"modelSelector.capability.unknown.title": "Data kapabilitas untuk model ini tidak tersedia",
```

`{cap}` is interpolated with the value of `t(CAPABILITY_META.labelKey)` (e.g. "Tools" / "Alat"). Placeholder is `{cap}` — word-char only, compliant with the i18n layer's simple replacement rule.

---

## 2. Deliverable 2 — Agent plugin/MCP banner

### 2.1 Placement & scope

One banner, **scoped to the selected agent + current workspace** (AC-7: reads agent/workspace state, NOT model state). Sits at the **top of `.selector-popover` content**, above `.selector-search-container`, as a persistent context header. Collapsed by default.

Pop vertical order in the popover becomes:
1. `.selector-agent-banner` (NEW)
2. `.selector-search-container` (search + favorites toggle)
3. `.selector-capability-filters`
4. `Combobox.Listbox`
5. `.selector-unavailable-disclosure` (if any)
6. `.selector-footer`

### 2.2 Collapsed layout

Single line, slim:

```
[Plug icon]  Agent opencoder · 7 plugins · 9/13 MCP servers connected          [▾]
```

- Container `.selector-agent-banner`: `background: var(--surface-muted)`; `border-bottom: 1px solid var(--border-base)`; `border-radius: 0` (square); `padding: 4px 12px`; `font-size: 11px`; `color: var(--text-secondary)`; full-width clickable row (`cursor: pointer`).
- Leading `Plug` icon (lucide, already imported via `PlugZap` in `model-selector.tsx:4`; prefer `Plug` for the banner — verify import), `w-3.5 h-3.5`, `color: var(--text-muted)`.
- Trailing chevron `ChevronDown` (already imported), `w-3 h-3`, `color: var(--text-muted)`; rotates 180° when expanded (`transform: rotate(180deg)`); transition respects `prefers-reduced-motion: reduce` → no transition.
- `aria-expanded` on the toggle row; `aria-controls` points at the expanded panel id.

### 2.3 Expanded layout

Clicking the collapsed row expands a panel directly below the summary line, inside the same `.selector-agent-banner` block. Two stacked sublists:

```
[Plug] Agent opencoder · 7 plugins · 9/13 MCP servers connected          [▴]
─────────────────────────────────────────────────────────────────────────────
Plugins (7)
  roster.mjs   codenomad.ts   NomadWorks   …   (comma- or chip-separated)

MCP servers (9 connected / 4 failed)
  ✓ server-a   ✓ server-b   ✓ server-c   …
  ✗ HyperAgent   ✗ ObsidianKnowledgeMCP   ✗ Brand3dObsidianMCP   ✗ starworld-main
  Tracked in SCR-2026-12-05-002
```

- Panel `background: var(--surface-base)`; `border-top: 1px solid var(--border-muted)`; `padding: 8px 12px`; `border-radius: 0`.
- Sublist headers: `11px`, `font-weight: 500`, `color: var(--text-secondary)`.
- Plugin entries: `11px`, `color: var(--text-muted)`, inline, gap `4px`. Use `code`-style surface (`background: var(--surface-code)`, `padding: 1px 4px`, `border-radius: 0`) per plugin name to read as identifiers, not prose.
- MCP connected row: leading `CheckCircle` (already imported), `w-3 h-3`, `color: var(--status-success)`; name `color: var(--text-secondary)`.
- MCP failed row: leading `AlertCircle` or `XCircle` (already imported), `w-3 h-3`, `color: var(--status-error)`; name `color: var(--text-secondary)`; optional `title` with the server's error detail if available from `/mcp`.
- Failed reference annotation: `10px`, `color: var(--text-muted)`, italic, **not a button** — a static text label `Tracked in SCR-2026-12-05-002` so the user/dev knows where the fix lives. Do not link to a route unless `/mcp/health` (or equivalent) exists; if it does, make it a muted inline link. Default: static text.

### 2.4 Failed-server display

- Failed servers are listed inline with the connected ones under the same MCP sublist header, distinguished only by the leading icon (`✗` red vs `✓` green) and the per-row `title` tooltip carrying the error detail.
- If `failed === 0`: header reads `MCP servers (9 connected)` and no failed rows render. Do not show the SCR-002 annotation when there are no failures.
- If `total === 0`: render the summary `… · no MCP servers` (see §2.7) and skip the MCP sublist entirely in the expanded panel.
- Banner is **informational only** (R7 mitigation). No per-server retry button, no refresh button. The whole banner re-renders on provider fetch (§2.5).

### 2.5 Data source, refresh, and state boundary (AC-7)

- **State boundary:** The banner MUST NOT read `model.capabilities`, the selected model id, or any per-model field. It reads:
  - **Agent name** — from the session/instance context bound to `props.instanceId` (the same agent identity the selector already uses). Wire to the agent label available in the session store, not to anything in the model row.
  - **Plugins** — from the engine `/config` payload (plugin list). Already fetched engine-side; reuse the existing config fetch, do not add a new one.
  - **MCP servers + connected/failed status** — from the engine `/mcp` payload.
- **Refresh:** Re-render on the same cadence as `fetchProviders` (existing call at `model-selector.tsx:156-159` and on `model-sync-complete` at `:162-168`). **No tight poll.** This is the R7 mitigation — failed servers may flap, and the banner must not become a live health monitor.
- **No model coupling:** The banner component receives `{ agentName, plugins, mcpServers }` as props, derived once per provider fetch. It does not subscribe to model selection. Keep it a pure presentational component.

### 2.6 Interaction & accessibility

- Whole collapsed row is a button toggle (`role="button"`, `tabindex="0"`, Enter/Space activate).
- `aria-expanded`, `aria-controls` on the toggle; expanded panel has matching `id`.
- Chevron rotation transition: `transition: transform 150ms ease-out`; under `@media (prefers-reduced-motion: reduce)` → `transition: none`.
- Clicking the banner toggle must not close the Combobox popover (reuse the existing `preventListboxPress` / `suppressNextClose` pattern from `model-selector.tsx:418-426`).

### 2.7 Empty states

| Condition | Collapsed summary | Expanded panel |
|-----------|-------------------|----------------|
| 0 plugins, 0 MCP | `Agent {agent} has no plugins or MCP servers connected.` | No sublists; show the same empty line once. |
| 0 plugins, MCP present | `Agent {agent} · no plugins · {connected}/{total} MCP servers connected` | Skip Plugins sublist; show MCP sublist only. |
| Plugins present, 0 MCP | `Agent {agent} · {count} plugins · no MCP servers` | Skip MCP sublist; show Plugins sublist only. |

### 2.8 i18n keys to add (EN + ID)

Pluralization is manual per AGENTS.md (`.one` / `.other`). Indonesian does not distinguish singular/plural for "plugin" or "server MCP" in UI usage, so `.one` and `.other` are intentionally identical for ID.

**EN:**
```
"modelSelector.agentBanner.summary.template": "Agent {agent} · {plugins} · {mcp}",
"modelSelector.agentBanner.summary.plugins.one": "{count} plugin",
"modelSelector.agentBanner.summary.plugins.other": "{count} plugins",
"modelSelector.agentBanner.summary.mcp.connected.one": "{connected}/{total} MCP server connected",
"modelSelector.agentBanner.summary.mcp.connected.other": "{connected}/{total} MCP servers connected",
"modelSelector.agentBanner.summary.mcp.none": "no MCP servers",
"modelSelector.agentBanner.summary.plugins.none": "no plugins",
"modelSelector.agentBanner.empty": "Agent {agent} has no plugins or MCP servers connected.",
"modelSelector.agentBanner.plugins.header": "Plugins ({count})",
"modelSelector.agentBanner.mcp.header": "MCP servers ({connected} connected / {failed} failed)",
"modelSelector.agentBanner.mcp.header.allConnected": "MCP servers ({connected} connected)",
"modelSelector.agentBanner.mcp.connected": "{server} — connected",
"modelSelector.agentBanner.mcp.failed": "{server} — failed",
"modelSelector.agentBanner.mcp.failedRef": "Tracked in SCR-2026-12-05-002",
"modelSelector.agentBanner.toggle.ariaLabel": "Toggle agent plugins and MCP servers",
```

**ID:**
```
"modelSelector.agentBanner.summary.template": "Agen {agent} · {plugins} · {mcp}",
"modelSelector.agentBanner.summary.plugins.one": "{count} plugin",
"modelSelector.agentBanner.summary.plugins.other": "{count} plugin",
"modelSelector.agentBanner.summary.mcp.connected.one": "{connected}/{total} server MCP terhubung",
"modelSelector.agentBanner.summary.mcp.connected.other": "{connected}/{total} server MCP terhubung",
"modelSelector.agentBanner.summary.mcp.none": "tidak ada server MCP",
"modelSelector.agentBanner.summary.plugins.none": "tidak ada plugin",
"modelSelector.agentBanner.empty": "Agen {agent} tidak memiliki plugin atau server MCP yang terhubung.",
"modelSelector.agentBanner.plugins.header": "Plugin ({count})",
"modelSelector.agentBanner.mcp.header": "Server MCP ({connected} terhubung / {failed} gagal)",
"modelSelector.agentBanner.mcp.header.allConnected": "Server MCP ({connected} terhubung)",
"modelSelector.agentBanner.mcp.connected": "{server} — terhubung",
"modelSelector.agentBanner.mcp.failed": "{server} — gagal",
"modelSelector.agentBanner.mcp.failedRef": "Ditindaklanjuti di SCR-2026-12-05-002",
"modelSelector.agentBanner.toggle.ariaLabel": "Alihkan plugin dan server MCP agen",
```

Compose the collapsed summary in code from `summary.template` + the `plugins.one|other|none` and `mcp.connected.one|other|none` parts, then interpolate `{agent}`, `{plugins}`, `{mcp}`.

---

## 3. Styling & token compliance (AGENTS.md)

- **Square corners:** All new elements (`selector-agent-banner`, unknown chip, unsupported-icon slash container) use `border-radius: 0`. The existing `.selector-popover` outer `rounded-md` is pre-existing and unchanged; internal new surfaces are square per the repo rule. Flag: the existing `.selector-capability-toggle` uses `border-radius: 3px` — a minor pre-existing inconsistency with the square-corners rule; do not propagate it to new elements.
- **Token reuse:** `--text-muted`, `--text-secondary`, `--surface-muted`, `--surface-code`, `--border-base`, `--border-muted`, `--status-error`, `--status-success`. **No new CSS variables.** Capability icon colors stay sourced from `CAPABILITY_META` (single source of truth).
- **Utility/class reuse:** New classes `.selector-agent-banner`, `.selector-cap-icon--unsupported`, `.selector-cap-unknown-chip` belong in `packages/ui/src/styles/components/selector.css` beside existing `.selector-*` peers (AGENTS.md: co-locate scoped component styles). Keep `selector.css` under the ~150-line guidance by splitting if needed — see §4.
- **i18n:** All user-visible strings go through `t(...)`. No hardcoded English. Keys added to all locales (EN/ID specified here; dev mirrors to es/fr/de/ne/ru). No English-only import paths.
- **No code changes this task** — this file is the only edit.

---

## 4. Implementation handoff notes for the developer (next task)

1. **File-length flag — `model-selector.tsx` is 773 lines** (warn >500, limit ~800 per AGENTS.md). Adding the banner + reworking `CapabilityIcons` in place will push it over. **Recommend extraction:**
   - `packages/ui/src/components/model-selector/capability-icons.tsx` — the reworked `CapabilityIcons` (§1).
   - `packages/ui/src/components/model-selector/agent-banner.tsx` — the new `AgentPluginMcpBanner` (§2), pure presentational, props `{ agentName, plugins, mcpServers }`.
   - `model-selector.tsx` imports both. This keeps each file well under the limits and honors single-responsibility.
2. **`selector.css` is 487 lines.** Adding banner + capability-state styles will push it past ~150-line guidance for a single component file. **Recommend splitting** into `packages/ui/src/styles/components/selector/` with `selector.css` as the lean aggregator (`@import`-ing subfiles), per AGENTS.md aggregate-file rule.
3. **Type contract:** `Model.capabilities` stays `ModelCapabilities | undefined` (TECH_NOTES I-5). The renderer branches on `undefined` (unknown) vs boolean per flag. No type widening.
4. **Data wiring for the banner:** dev must confirm where the agent name + plugin list + MCP server list are already available in the UI store. Per TECH_NOTES Q4, these come from `/config` (plugins) + `/mcp` (servers). If the UI store does not already expose them, add a thin read alongside `fetchProviders` — **no tight poll** (R7).
5. **Verify `Ban` / `Plug` lucide imports** exist in the project's `lucide-solid` version before depending on them; `Info`, `ChevronDown`, `CheckCircle`, `AlertCircle` are already imported in `model-selector.tsx:4`.

---

## 5. Acceptance-criteria traceability (this spec)

- **AC-1** (unknown vs false vs supported visual treatment + tooltips EN/ID) → §1.2, §1.4, §1.6.
- **AC-2** (agent banner layout, content, expand behavior, failed-server display, i18n EN/ID) → §2.2–§2.4, §2.7, §2.8.
- **AC-3** (respects AGENTS.md styling/i18n rules) → §3, §1.6, §2.8 (square corners, token reuse, all-locale i18n, no hardcoded strings).
- **AC-4** (no code changes; text/spec only; written to `UI_NOTES.md`) → this file is the sole edit.
