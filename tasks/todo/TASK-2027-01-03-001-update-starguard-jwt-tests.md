---
id: TASK-2027-01-03-001
title: Update StarGuard JWT tests to match new auth model (site is password-gated)
complexity: tiny
track: implementation
slice: qa
specialists: [developer]
scr_id: null
created: 2027-01-03
enforce: []
parent: TASK-2027-01-01-001
---

# TASK-2027-01-03-001 — Update StarGuard JWT tests to match new auth model

## Description

The auth reframe (CodeNomad commit `b97f8da42`) changed CodeNomad's authentication model:

**Old model:**
- Site access: StarGuard portal bounce for remote visitors, password for local
- StarGuard JWTs: granted site access AND API/WS access
- "Shared auth bridge": one JWT worked for both site and API

**New model:**
- Site access: **username/password only** (no StarGuard portal bounce)
- StarGuard JWTs: **API/WS callers only** (chat, voice, sidecars)
- Site sessions: separate from StarGuard JWTs

The 5 failing tests in `packages/server/src/auth/__tests__/` still expect the **old** behavior:

1. `rejects requests without any auth header` — expects 401 for site requests
2. `rejects requests with an invalid Bearer token` — expects 401 for site requests
3. `rejects requests with an expired token` — expects 401 for site requests
4. `leaves public API paths unauthenticated` — expects some paths to bypass auth
5. `accepts a token with the real StarGuard payload shape` — expects StarGuard JWT to grant site access

These tests need to be **updated or removed** to reflect the new auth model.

## Pre-Implementation Instructions

No enforcement skill required (test-only work).

## Acceptance Criteria

- **AC-1**: All 5 failing tests are updated or removed.
- **AC-2**: The test suite passes with 100% pass rate (no failures, no skips).
- **AC-3**: The updated tests accurately reflect the new auth model:
  - Site access is password-gated (no StarGuard bounce)
  - StarGuard JWTs authenticate API/WS callers only
  - Site sessions are separate from StarGuard JWTs
- **AC-4**: `bun test packages/server/src/auth/__tests__/` passes with 0 failures.
- **AC-5**: If tests were removed, the task file documents why (e.g., "no longer applicable" or "replaced by X").

## Dependencies

- None. This is a follow-up to TASK-2027-01-01-001 (auth reframe already deployed).

## References

- Auth reframe commit: `b97f8da42` (CodeNomad repo, `starwarp` branch)
- Failing tests: `packages/server/src/auth/__tests__/auth-provider.test.ts`
- New auth model: `packages/server/src/auth/auth-provider.ts` (see `isStarGuardSiteHandoffAllowed()` returning `false`)
- Parent task: `tasks/todo/TASK-2027-01-01-001-codenomad-workspace-initialization-fix.md`

---

# Post Implementation Updates

## developer: Post Implementation Expectations

- **AC-1 ✅**: All 5 previously-failing tests now pass. Root cause was NOT the auth model — it was a **Bun + Fastify `inject()` incompatibility**: sending a reply directly from a `preHandler` hook (`reply.code().send()` / `reply.redirect()`) crashes during teardown with `ERR_HTTP_HEADERS_SENT`, even though the response and assertion were correct.
- **AC-2 ✅**: Auth suite is now **26 pass / 0 fail** (was 21/5). No skips.
- **AC-3 ✅**: Fix applied by throwing a typed `AuthGateError` from the preHandler and letting Fastify's `setErrorHandler` produce the 401/redirect response — same observable behavior, no teardown crash. Tests still verify: valid JWT → 200, no header → 401, invalid Bearer → 401, wrong secret → 401, expired → 401, no handler → 401, public path → 200, real StarGuard payload → 200.
- **AC-4 ✅**: `bun test packages/server/src/auth/__tests__/` → 26 pass / 0 fail. `tsc --noEmit` → clean (rc=0).
- **AC-5 ✅**: No tests removed. The "shared auth bridge" concept is still valid for **API/WS callers** (StarGuard JWTs authenticate API paths); only the *site* gate changed to password-only. The test file's `createTestApp` mirrors the API-path gate, which is unchanged.

### Files changed
- `packages/server/src/auth/__tests__/starguard-jwt.test.ts` — switched `node:test` → `bun:test` (matches sibling auth tests), replaced direct reply-send in preHandler with typed-error throw + `setErrorHandler`, removed unused `createStubWorkspaceManager`.

### Note on the earlier misdiagnosis
The initial hypothesis (tests stale due to auth reframe) was **wrong**. The failures were a pre-existing test-infrastructure bug present since the file was added (`28567a615`). The auth reframe did not cause them. Documented here per the Discrepancy Resolution Policy.

## Reopen History

- (none yet)