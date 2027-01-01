import type { MonitorStep } from "../api-types.js"
/**
 * Normalized channel monitor model (Ultron, wa, CodeNomad, NomadWorks, OpenCode → single shape).
 */

export type ChannelSource = "ultron" | "wa" | "codenomad" | "nomadworks" | "opencode"

export type ChannelHealth = "up" | "degraded" | "down" | "unknown"

export interface ChannelStatusRow {
  id: string
  source: ChannelSource
  label: string
  health: ChannelHealth
  detail?: string
  lastMessageAt?: string | null
  metadata?: Record<string, unknown>
}

export interface ChannelMessage {
  id: string
  role: "user" | "assistant" | "system" | "merchant" | "customer" | "ai" | "unknown"
  content: string
  at?: string | null
  direction?: "in" | "out"
  /** Tool calls made after the text, in order. */
  steps?: MonitorStep[]
}

export interface ChannelConversation {
  id: string
  source: ChannelSource
  channel: string
  peerId: string
  /** The row this one works for: a sub-agent's parent session. Set only when that row is listed too. */
  parentId?: string
  title: string
  preview?: string | null
  status?: string | null
  unreadCount?: number
  lastMessageAt?: string | null
  updatedAt?: string | null
}

export interface MonitorAlert {
  /** The same for the same problem on every poll, so it can be followed over time. */
  id: string
  severity: "info" | "warning" | "error" | "critical"
  code: string
  title: string
  message: string
  /** Name of the thing it is about, for a page that words the alert itself. */
  subject?: string
  /** When the problem was first seen. */
  at: number
  source?: ChannelSource
}

/** An agent that is waiting for a person. The text of the request is never copied here: only what kind of answer it needs. */
export interface InboxItem {
  id: string
  /** The conversation the request belongs to, so the page can link to it. */
  conversationId: string
  kind: "permission" | "question"
  since: string
}

export interface MonitorSnapshot {
  updatedAt: number
  channels: ChannelStatusRow[]
  conversations: ChannelConversation[]
  alerts: MonitorAlert[]
  inbox: InboxItem[]
}

export interface MonitorConversationsResponse {
  conversations: ChannelConversation[]
  updatedAt: number
}

export interface MonitorChannelsResponse {
  channels: ChannelStatusRow[]
  updatedAt: number
}