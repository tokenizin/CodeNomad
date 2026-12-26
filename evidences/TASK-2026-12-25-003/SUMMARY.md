# Evidence: TASK-2026-12-25-003 agent task inbox (W3)

**Scope:** S2 / W3. Branch `starwarp`.

## Behaviour

- A permission or question that a running agent is waiting on now appears in the channel monitor's Inbox tab, with the
  conversation it belongs to and how long it has waited.
- An ask leaves the inbox when it is answered, or when its run ends (final, error or exit).
- Rows show only the kind of request and the time. The request text and any file paths in it are never copied.
- The inbox is in memory. A restart ends the runs anyway.

## Checks

- `bun test src/monitor src/local-engine` in `packages/server`: 202 tests, 0 fail (log: `logs/server-tests.log`). This
  includes the new inbox mapper, tracker and service-wiring tests.
- A wider run (`bun test src/monitor src/local-engine src/server/__tests__`) shows 3 failures in
  `RemoteProxySessionManager`. The same 3 fail on the untouched baseline commit, so they predate this change.
- `npm run typecheck` at the repository root passes (UI and Electron), and so does `tsc --noEmit` for the server package.

## Not verified

- No browser check of the new tab. Layout and wording were not seen on screen.
- Only English strings were added. The other locales have no `monitor.ts` file and fall back to English for every
  monitor string, as before this change.
- `monitor-layout.css` is now about 170 lines, over the 150-line guideline. Splitting it was left for a later change.
- The monitor's own WhatsApp and Ultron collectors try their hosts during tests and are refused by the agent proxy;
  the service copes with that, as it did before.
