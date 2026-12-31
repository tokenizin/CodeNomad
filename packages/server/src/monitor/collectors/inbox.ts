import type { PendingAsk } from "../../local-engine/pending-asks.js"
import type { OpenCodeAsk } from "../opencode-asks.js"
import type { InboxItem } from "../types.js"
import { iso } from "./shared.js"

/** Maps the asks agents are waiting on to inbox rows. Only the kind and the time are kept, never the request itself. */
export function inboxFrom(asks: PendingAsk[]): InboxItem[] {
  return asks.map((ask) => ({
    id: `inbox:${ask.sessionKey}:${ask.requestId}`,
    conversationId: `codenomad:${ask.sessionKey}`,
    kind: ask.kind,
    since: iso(ask.since) ?? new Date(0).toISOString(),
  }))
}

/** The same for the asks of OpenCode sessions, sub-agents included. */
export function openCodeInbox(asks: OpenCodeAsk[]): InboxItem[] {
  return asks.map((ask) => ({
    id: `inbox:opencode:${ask.workspaceId}:${ask.requestId}`,
    conversationId: `opencode:${ask.workspaceId}:${ask.sessionId}`,
    kind: ask.kind,
    since: iso(ask.since) ?? new Date(0).toISOString(),
  }))
}
