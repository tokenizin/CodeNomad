---
id: TASK-2026-12-25-002
title: CodeNomad/NomadWorks secrets & keys indicator in session status panel (Alias AI airgap gateway)
complexity: standard
track: spec
slice: ui
status: active
assignee: business_analyst
origin: PO request 2026-12-25
depends_on: none
created: 2026-12-25
---

# Source of truth

- Live gateway probe (2026-12-25, `curl http://127.0.0.1:8787/` and `/health`): **200, `AIRGAP_ONLINE`** (node PID 91143, loopback only). Payload shape (identical on both paths):
  ```json
  {
    "status": "AIRGAP_ONLINE", "version": "0.1.0",
    "product": "Alias AI Local Privacy Gateway",
    "compliance": ["EU AI Act Article 14", "GDPR Article 25 (Privacy by Design)"],
    "upstream": "https://integrate.api.nvidia.com/v1",
    "nvidia_key_loaded": true,
    "rehydrate_mode": "PASSTHROUGH_PLACEHOLDERS",
    "uptime_seconds": 1944,
    "stats": {
      "total_requests": 0, "secrets_sanitized": 0, "rehydrated_secrets": 0,
      "active_vault_keys": 0, "cloud_entropy_leakage": "0.00% [VERIFIED]"
    }
  }
  ```
- No existing airgap/vault/sanitization code in this repo (grep: 0 relevant hits). This is a new feature, not a fix.
- Host surface: `packages/ui/src/components/instance/shell/right-panel/tabs/StatusTab.tsx` — accordion sections (yolo-mode, plan, background-processes, mcp, lsp, plugins). Sections render per instance; the gateway is server-global, not per-session.
- Server pattern to follow: `register*Routes(app, deps)` in `packages/server/src/server/routes/*.ts`, registered in `packages/server/src/server/http-server.ts` (e.g. `registerChannelMonitorRoutes`, line 494). UI polls via `packages/ui/src/lib/api-client.ts` (`serverApi`).
- i18n: all user-visible strings via `t()`; message parts in `packages/ui/src/lib/i18n/messages/<locale>/` (11 locales: de, en, es, fr, he, id, ja, ne, ru, zh-Hans). AGENTS.md: never hardcode UI strings; add key to en then every locale.

# PO request (verbatim intent)

Provide a CodeNomad and NomadWorks indicator in the status panel of the session for monitoring of the secrets and keys management, backed by `http://127.0.0.1:8787/`, with content indicators:

- **Alias AI Local Proxy** — "Zero-Knowledge Privacy Airgap Gateway running locally. Secrets are stripped before cloud egress."
- **Cloud Leakage** — `0.00%`
- **Sanitized Secrets** — `0`
- **Active Session Vault** — `0 keys`

# Scope (pre-sync)

BA and Tech Lead produce, in their returns (and appended to this file):

1. **BA**: precise requirements + numbered acceptance criteria. Resolve/flag ambiguities:
   - "CodeNomad and NomadWorks indicator": one shared section (gateway is used by both products) vs two separate indicators? What distinguishes them if two?
   - "Session" scoping: gateway stats are global/cumulative, not per-session — confirm the section must not claim per-session isolation, and not be gated on an active session.
   - Exact field mapping from the gateway payload above to the four PO indicators (incl. parsing `cloud_entropy_leakage: "0.00% [VERIFIED]"` → numeric + verified flag; `nvidia_key_loaded` → key-loaded state; `rehydrate_mode`, `compliance`, `uptime_seconds` — include or omit?).
   - Unavailable state: gateway down/timeout/malformed → explicit "unreachable" state, never fabricated zeros. Stale data marking if poll fails after a success.
2. **Tech Lead**: technical approach:
   - Browser must NOT fetch `127.0.0.1:8787` directly (breaks under tunnel/remote access, mixed content). Confirm server-side proxy: new `GET /api/airgap/status` route fetching loopback gateway server-side, normalizing, returning `available: false` on failure (no 500, no fake zeros). Env override e.g. `ALIAS_AI_GATEWAY_BASE_URL` (default `http://127.0.0.1:8787`), short fetch timeout.
   - Auth gate: which existing gate applies to `/api/*` (compare channel-monitor/meta routes)? Confirm no secret material is ever returned (counts/flags only — gateway payload already contains none).
   - UI: new StatusTab accordion section + poll interval + cleanup on unmount; pure formatting/parsing helpers with unit tests (server normalization + UI display helpers).
   - Error/edge handling: non-2xx, timeout, malformed JSON, missing fields, negative/non-numeric counters.

# Acceptance criteria (pre-sync)

- **AC-1**: BA returns requirements + numbered ACs covering all four PO indicators, field mapping, and unavailable/stale states.
- **AC-2**: Tech Lead returns the technical approach (proxy route, env config, timeout, auth gate, polling, tests) with file-level touch list.
- **AC-3**: The CodeNomad-vs-NomadWorks indicator ambiguity is explicitly resolved or flagged as an open PO decision in the SCR.
- **AC-4**: PMA drafts `docs/scrs/SCR-2026-12-25-001-*.md` from the sync and presents it to the PO for approval. No code is written before approval.

# Notes

- Do not invent gateway fields that do not exist in the probe payload. `secrets_sanitized` / `active_vault_keys` are cumulative gateway counters — do not label them per-session.
- All values shown must come from the live gateway via the proxy; the PO's `0.00% / 0 / 0 keys` are the *current* readings, not constants.

# Business Analyst: Requirements & Acceptance Criteria (pre-sync, 2026-12-25)

## Reviews

- BA verified the gateway is live at `127.0.0.1:8787` (200 on `/` and `/health`); `uptime_seconds` advanced 1944 → 4948 between the task-file probe and BA's re-probe, confirming the PO's `0 / 0 / 0 keys / 0.00%` are live cumulative readings, not constants.
- BA verified no existing airgap/vault/sanitization code in this repo (grep: 0 relevant hits; matches were model-throttle "gateway", command-registry "aliases", speech/shell "sanitize*"). New feature confirmed.
- BA verified 10 locale directories exist (`de, en, es, fr, he, id, ja, ne, ru, zh-Hans`), not 11 as stated in the Scope section above — discrepancy logged; AC-8 uses the verified count of 10.
- BA re-probe (second pass, same task): `/` and `/health` both 200 `AIRGAP_ONLINE`; `uptime_seconds` advanced 1944 → 14799 and the cumulative counters are now NON-ZERO (`secrets_sanitized: 390`, `rehydrated_secrets: 8`, `active_vault_keys: 60`, `total_requests: 3`, `cloud_entropy_leakage: "0.00% [VERIFIED]"`). This decisively confirms the PO's `0 / 0 / 0 keys / 0.00%` are live cumulative readings, not constants, and that the counters grow with gateway lifetime (not sessions).
- BA verified the auth-gate mechanics: `http-server.ts` `preHandler` (line 310) requires a session for any `/api/*` path (line 358 `requiresAuthForApi`); `/api/monitor/*` is NOT in `publicApiPaths` (line 318), so a new `GET /api/airgap/status` inherits the standard `/api/*` session gate with no exception — no secret material can leak because the gateway payload carries only the boolean `nvidia_key_loaded` (no key value). Redaction precedent: `routes/local-engine-redaction.ts` (strip secrets before the trust boundary; preserve presence via a boolean).

## Requirements

- **R1 — Single shared section.** The gateway is one server-global service with one set of cumulative counters and no per-product breakdown in the payload. The status panel gets ONE accordion section ("Alias AI Privacy Gateway") rather than two per-product indicators. Two sections would require per-product counters the gateway does not expose — flagged as an open PO decision with a recommendation (see OD-1).
- **R2 — Server-side proxy.** UI never fetches `127.0.0.1:8787` directly. New read-only route `GET /api/airgap/status` fetches the loopback gateway server-side, normalizes the payload, and returns `{ available: false, reason }` on any failure — no 500s, no fabricated zeros. Env override `ALIAS_AI_GATEWAY_BASE_URL` (default `http://127.0.0.1:8787`), short timeout. (Contract stated for the SCR; implementation is Tech Lead scope.)
- **R3 — Four PO indicators, exact mapping:**
  1. **Alias AI Local Proxy** — presence/state from `status` (`AIRGAP_ONLINE`) + `product` (`Alias AI Local Privacy Gateway`) + `version`. Static descriptive copy per PO: "Zero-Knowledge Privacy Airgap Gateway running locally. Secrets are stripped before cloud egress."
  2. **Cloud Leakage** — `stats.cloud_entropy_leakage` (`"0.00% [VERIFIED]"`) parsed into numeric percent + verified flag (suffix `[VERIFIED]`); display value with verified marker when the suffix is present, without it when absent.
  3. **Sanitized Secrets** — `stats.secrets_sanitized` (cumulative integer).
  4. **Active Session Vault** — `stats.active_vault_keys` (cumulative integer), displayed as "N keys".
- **R4 — Secondary detail rows (recommended, not headline).** `nvidia_key_loaded` → key-loaded chip; `compliance[]` → compliance list; `rehydrate_mode` → mode line. `uptime_seconds`, `stats.total_requests`, `stats.rehydrated_secrets` → recommend OMIT from the panel (uptime is redundant with the UI's own poll freshness; the other two were not requested). Open PO confirmation (OD-3).
- **R5 — Unavailable state.** Gateway down / timeout / non-2xx / malformed JSON / missing fields → explicit "unreachable" state. Never fabricated zeros.
- **R6 — Stale state.** Poll failure after a previous success → keep last-good values visible with a stale marker and last-success timestamp; values refresh and the marker clears when the gateway answers again.
- **R7 — Not session-gated.** The section renders on every instance regardless of whether a session is selected (unlike yolo-mode/plan which are session-gated). Gateway stats are global/cumulative; the section must not claim per-session isolation and must not disappear with no session.
- **R8 — i18n.** All user-visible strings via `t()`; keys added to `en` and all 10 locales.
- **R9 — No secret material.** Counts/flags/strings only. The proxy must never return the NVIDIA key value (the payload only exposes the boolean `nvidia_key_loaded`), and must not echo credentials.

## Open PO decisions

- **OD-1 (flagged): one shared vs two indicators.** Recommendation: ONE shared section. There is nothing in the payload to distinguish a "CodeNomad" vs "NomadWorks" view (no per-product counters or tags); two sections would fabricate a distinction. What would distinguish them: the gateway exposing per-product request counters — a gateway-side change, out of scope here.
- **OD-2 (resolved by BA): session scoping.** Confirmed — stats are global/cumulative (verified live twice: uptime advanced 1944 → 14799 and counters grew to `secrets_sanitized: 390` / `active_vault_keys: 60` with gateway lifetime, not sessions). The section must not claim per-session isolation and must not be gated on an active session. The "Active Session Vault" label is the PO's wording for the `active_vault_keys` counter; because that counter is now 60 and is a *global* count of currently-held vault keys, the UI must present it as a global count, and the section copy/tooltip must NOT imply these keys are scoped to the selected session. If the PO wants a per-session vault, that requires a gateway-side per-session counter the gateway does not currently expose (out of scope here).
- **OD-3 (flagged): secondary fields.** Recommendation: include `nvidia_key_loaded`, `compliance`, `rehydrate_mode` as compact secondary rows; omit `uptime_seconds`, `total_requests`, `rehydrated_secrets`. PO to confirm or amend.

## Acceptance criteria (BA, numbered)

- **AC-1**: A new accordion section renders in the session status panel on every instance, labeled and described via i18n keys (`instanceShell.rightPanel.sections.*` family), with an info tooltip explaining it reflects the local Alias AI Privacy Gateway.
- **AC-2**: The four PO indicators map exactly as R3 (Alias AI Local Proxy ← `status`/`product`/`version`; Cloud Leakage ← `stats.cloud_entropy_leakage`; Sanitized Secrets ← `stats.secrets_sanitized`; Active Session Vault ← `stats.active_vault_keys`). No other payload field is displayed as a headline indicator.
- **AC-3**: `cloud_entropy_leakage` parsing is correct for `"0.00% [VERIFIED]"` (numeric `0.00` + verified) and degrades gracefully: a value without the `[VERIFIED]` suffix renders without a verified claim; an unparseable value renders that indicator as unavailable while the rest of the section stays visible.
- **AC-4**: Gateway unreachable (down, timeout, non-2xx, malformed JSON) produces an explicit unreachable state in the UI; at no point does the UI display fabricated zero values that did not come from the gateway.
- **AC-5**: After a successful poll, a failed poll marks the last-good snapshot stale (badge + last-success timestamp); a subsequent success clears the stale marker.
- **AC-6**: The section is visible with no session selected (not gated on `activeSession`), unlike the yolo-mode and plan sections.
- **AC-7**: All counter labels/tooltip text describe the values as cumulative gateway totals; no copy claims per-session or per-product isolation.
- **AC-8**: Every user-visible string goes through `t()`; new keys exist in `en` and all 10 locales (`de, en, es, fr, he, id, ja, ne, ru, zh-Hans`).
- **AC-9**: No response from the new route contains secret material — counts, flags, and non-sensitive strings only; the NVIDIA key value is never returned (boolean presence only).
- **AC-10**: OD-1 and OD-3 are explicitly recorded as open PO decisions in the SCR (AC-3 of the task file); no code is written before PO approval (AC-4 of the task file).

## Discussion Record

- PO request 2026-12-25 (verbatim intent preserved in "PO request" section above). BA pre-sync analysis appended 2026-12-25; PMA to draft `docs/scrs/SCR-2026-12-25-001-*.md` from this sync.

# Tech Lead: Technical Approach (pre-sync, 2026-12-25)

## Reviews / confirmations

- Verified the server route pattern: `register*Routes(app, deps)` in `packages/server/src/server/routes/*.ts`, registered in `http-server.ts` (`registerChannelMonitorRoutes` call at line 482, import at line 65). A new `registerAirgapRoutes(app)` follows this exactly.
- Verified the auth gate: `http-server.ts` `preHandler` (line 310) gates any `/api/*` path via `requiresAuthForApi` (line 358). `/api/airgap/status` is NOT in `publicApiPaths` (line 318), so it inherits the standard `/api/*` session gate — no exception, no loopback-only restriction needed (the response carries no secret material; `nvidia_key_loaded` is a boolean, the key value is never in the payload). Matches BA R9 / AC-9.
- Verified the closest server analog: `packages/server/src/local-llm/service.ts` — env override (`OLLAMA_BASE_URL`), `AbortSignal.timeout`, `available:false` fallback on any failure (never throws), pure parse helpers + colocated `service.test.ts` (node:test + node:assert/strict). The airgap service mirrors this shape.
- Verified the UI poll/cleanup precedent: `setInterval` + `onCleanup(() => clearInterval(...))` (`model-selector.tsx:149-150`, `session-list.tsx:71-72`). The channel-monitor store (`stores/channel-monitor.ts`) is the precedent for a polled global snapshot with refresh + catch.
- Verified i18n: flat `"dot.keys"` strings, `as const`, merged per locale; `mergeMessageParts` throws on duplicate keys across parts. `t()` reaches StatusTab via `props.t`. Interpolation is `/\{(\w+)\}/g` (word-char placeholders only — no hyphens). 10 locale `instance.ts` files confirmed (de, en, es, fr, he, id, ja, ne, ru, zh-Hans) — the Scope section's "11 locales" is the discrepancy BA already caught; verified count is 10.
- Verified test runners: server `bun test --isolate __tests__ src` (auto-discovers colocated `*.test.ts`); UI `node --import tsx --test <explicit globs>` — a new UI test file is NOT auto-discovered and MUST be added to `packages/ui/package.json` `scripts.test`. (Touch-list item / gotcha.)
- Confirmed no existing airgap/vault/sanitization code (rg: only an unrelated `iconv-lite` encoding-table hit). New feature.

## Technical approach

### 1. Server — `GET /api/airgap/status`

New service `packages/server/src/airgap/service.ts`:
- `normalizeGatewayBase(baseUrl?)`: trim + strip trailing slashes; default `process.env.ALIAS_AI_GATEWAY_BASE_URL?.trim() || "http://127.0.0.1:8787"`. (Pure, testable.)
- `parseCloudEntropyLeakage(raw)`: parse `"0.00% [VERIFIED]"` → `{ percent: number|null, verified: boolean, raw: string|null }`. Regex `/^\s*([0-9]*\.?[0-9]+)\s*%\s*(\[VERIFIED\])?\s*$/i`; `verified` true only when the `[VERIFIED]` suffix is present; no match → `percent: null`. (Pure, testable.)
- `normalizeCounter(value)`: finite, non-negative integer → number; else `null` (never fabricate 0 for negative/non-numeric). (Pure, testable.)
- `normalizeAirgapPayload(payload)`: map gateway JSON → normalized contract; per-field `null` on missing/invalid (graceful degradation; section stays visible, only the affected indicator is unavailable). (Pure, testable.)
- `fetchAirgapStatus(baseUrl?)`: `fetch(`${host}/`, { signal: AbortSignal.timeout(AIRGAP_GATEWAY_TIMEOUT_MS) })`; on throw → `{available:false, reason:"timeout"|"unreachable"}`; on non-2xx → `{available:false, reason:"non_2xx"}`; on malformed JSON / non-object → `{available:false, reason:"malformed"}`; on success → `{available:true, ...normalizeAirgapPayload(json)}`. Never throws, never 500. (Async; the unreachable/timeout branches are testable against a dead port, mirroring `local-llm/service.test.ts`.)

New route `packages/server/src/server/routes/airgap.ts`:
- `registerAirgapRoutes(app)` → `app.get("/api/airgap/status", async (_req, reply) => reply.send(await fetchAirgapStatus()))`. Always 200 (the `available:false` body is the failure channel). Thin — all logic in the service.

Modified `packages/server/src/server/http-server.ts`:
- Import `registerAirgapRoutes` (near line 65) and call `registerAirgapRoutes(app)` next to `registerChannelMonitorRoutes(app, { channelMonitor })` (line 482). No deps needed (the service reads env + fetches).

Modified `packages/server/src/api-types.ts` (+ re-export in `packages/api-types/src/index.ts`):
- Add the shared response contract: `AirgapStatusResponse` (discriminated union `available:true|false`), `AirgapUnavailableReason` (`"unreachable"|"timeout"|"non_2xx"|"malformed"`), `AirgapCloudLeakage`, `AirgapStats`. (Canonical shared-contract path, matching `MonitorSnapshotPayload`.)

Timeout: `AIRGAP_GATEWAY_TIMEOUT_MS = 2000` (module const; loopback fetch is sub-ms, 2s is generous). Not env-overridable (the task specifies only `ALIAS_AI_GATEWAY_BASE_URL`); note it could be made env-overridable if needed.

### 2. UI — StatusTab section + poll

Modified `packages/ui/src/lib/api-client.ts`:
- Add `fetchAirgapStatus(): Promise<AirgapStatusResponse>` to `serverApi`, using `request("/api/airgap/status")`. (`request` attaches StarGuard bearer + credentials and throws only on a CodeNomad-server failure; a gateway-down arrives as a resolved `{available:false}`.)

New `packages/ui/src/lib/airgap-status.ts` (pure display helpers) + colocated `airgap-status.test.ts` (node:test + node:assert/strict, mirroring `model-sync/capability-state.test.ts`):
- `formatCloudLeakage(leakage)` → display string (`"0.00%"` + verified marker when `verified`; plain `"0.00%"` when not; unavailable when `percent === null`).
- `formatKeyCount(n)` → `"N keys"` / unavailable when `null`.
- `deriveAirgapDisplayState(response)` → `{ kind: "ok"|"unreachable"|"stale", ... }` (drives the section's render: live / unreachable / stale-with-last-good).
- (Pure, no Solid imports — testable in isolation.)

Modified `packages/ui/src/components/instance/shell/right-panel/tabs/StatusTab.tsx`:
- Add an `"airgap"` entry to `statusSections` (`labelKey`/`tooltipKey` in the `instanceShell.rightPanel.sections.airgap` family; `render: renderAirgapSection`).
- Polling in the component body: `onMount` → `setInterval(() => void pollAirgap(), AIRGAP_POLL_MS)`; `onCleanup(() => clearInterval(timer))`. Signals: `lastGood`, `stale`, `lastSuccessAt`. On success (`available:true`): `lastGood = res`, `stale = false`, `lastSuccessAt = now`. On failure (`available:false` OR `request` throws): if `lastGood` → `stale = true` (keep last-good visible + stale badge + last-success timestamp); else → unreachable state. Never render fabricated zeros.
- `renderAirgapSection` reads the signals and uses the pure helpers; shows live / unreachable / stale states explicitly.
- Structural note: the section is NOT gated on `activeSession` (BA R7/AC-6) — it renders on every instance. Polling lives in the StatusTab body (runs while the Status tab is mounted), independent of accordion expansion. (Optional refinements, flagged not required: poll only when the section is expanded, or move to a shared store to dedupe across open instances.)

Modified `packages/ui/package.json`:
- Add `src/lib/airgap-status.test.ts` to `scripts.test` (the UI runner enumerates explicit globs; without this the new test is never executed). — Touch-list item / gotcha.

Poll interval: `AIRGAP_POLL_MS = 15000` (recommended; 30000 matches the channel-monitor cadence if consistency is preferred). Tunable.

### 3. i18n

Modified (10 files): `packages/ui/src/lib/i18n/messages/{en,de,es,fr,he,id,ja,ne,ru,zh-Hans}/instance.ts`.
- New keys in the `instanceShell.rightPanel.sections.airgap` family (section label + tooltip) and `instanceShell.airgap.*` (the four indicator labels, the unavailable/stale states, the key-loaded chip, the compliance list, the rehydrate-mode line, the last-success timestamp). All user-visible strings via `props.t(...)`; placeholders word-char only (`{count}`, `{percent}` — no hyphens). Add to `en` first, then every other locale (missing keys fall back to en, so gaps are easy to miss — BA R8/AC-8). 10 locale dirs total; en is the reference source, the other 9 get translations.

## File-level touch list

NEW:
- `packages/server/src/airgap/service.ts` — fetch + normalize (pure helpers + `fetchAirgapStatus`).
- `packages/server/src/airgap/service.test.ts` — node:test unit tests (normalize + unreachable fallback).
- `packages/server/src/server/routes/airgap.ts` — `registerAirgapRoutes` (thin route).
- `packages/ui/src/lib/airgap-status.ts` — pure display helpers.
- `packages/ui/src/lib/airgap-status.test.ts` — node:test unit tests (display helpers).

MODIFIED:
- `packages/server/src/server/http-server.ts` — import + `registerAirgapRoutes(app)`.
- `packages/server/src/api-types.ts` — `AirgapStatusResponse` + related types.
- `packages/api-types/src/index.ts` — re-export the new types.
- `packages/ui/src/lib/api-client.ts` — `serverApi.fetchAirgapStatus()`.
- `packages/ui/src/components/instance/shell/right-panel/tabs/StatusTab.tsx` — airgap section + poll/cleanup/stale.
- `packages/ui/package.json` — add the new UI test to `scripts.test`.
- `packages/ui/src/lib/i18n/messages/{en,de,es,fr,he,id,ja,ne,ru,zh-Hans}/instance.ts` (10 files) — i18n keys.
- `codemap.yml` (root) — add the new server/UI files to `internals` (CodeNomad convention).

## Edge cases (must never 500, never fabricate zeros)

- Gateway down / connection refused → `{available:false, reason:"unreachable"}`.
- Timeout (AbortSignal fires) → `{available:false, reason:"timeout"}`.
- Non-2xx gateway status → `{available:false, reason:"non_2xx"}`.
- 2xx but malformed JSON / non-object body → `{available:false, reason:"malformed"}`.
- 2xx valid JSON but missing/invalid fields → `available:true` with `null` per affected field; the section stays visible and only that indicator shows unavailable (BA AC-3).
- `cloud_entropy_leakage` without `[VERIFIED]` → renders without the verified claim; unparseable → that indicator unavailable, rest visible.
- Negative / non-numeric counters → `null` (UI shows unavailable, never 0).
- CodeNomad server itself unreachable (the UI `request` throws) → UI catches → stale (if last-good) else unreachable. Two-layer failure model: gateway-down arrives as resolved `{available:false}`; server-down arrives as a thrown error. Both handled.

## Technical endorsement of BA decisions

- OD-1 (one shared vs two indicators): endorse ONE shared section (BA R1). The payload has no per-product counters/tags; two sections would fabricate a distinction. This resolves task AC-3 (the CodeNomad-vs-NomadWorks ambiguity) as an open PO decision with a technical recommendation — recorded for the SCR.
- OD-2 (session scoping): endorse — stats are global/cumulative; the section is not session-gated and must not claim per-session isolation.
- OD-3 (secondary fields): endorse BA's recommendation (include `nvidia_key_loaded`, `compliance`, `rehydrate_mode` as compact secondary rows; omit `uptime_seconds`, `total_requests`, `rehydrated_secrets` from the panel). The route may still return the full normalized shape (faithful proxy); the UI selects what to render per OD-3.
