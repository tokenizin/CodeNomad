import type { FastifyReply, FastifyRequest } from "fastify"
import type { StarGuardJwtHandler, StarGuardPayload } from "../../auth/starguard-jwt"

// ── Auth helper ──────────────────────────────────────────────

export async function requireAuth(request: FastifyRequest, reply: FastifyReply, handler?: StarGuardJwtHandler): Promise<StarGuardPayload | null> {
  if (!handler) {
    reply.code(503)
    return null
  }
  const authHeader = (request.headers.authorization ?? "") as string
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : ""
  if (!token) {
    reply.code(401)
    return null
  }
  const payload = await handler.verify(token)
  if (!payload) {
    reply.code(401)
    return null
  }
  return payload
}

// ── Role mapping ─────────────────────────────────────────────

const ROLE_MAP: Record<string, string> = {
  user: "USER",
  assistant: "ASSISTANT",
  system: "SYSTEM",
  tool_call: "TOOL_CALL",
  tool_result: "TOOL_RESULT",
  USER: "USER",
  ASSISTANT: "ASSISTANT",
  SYSTEM: "SYSTEM",
  TOOL_CALL: "TOOL_CALL",
  TOOL_RESULT: "TOOL_RESULT",
}

export function mapRole(role: string): string {
  return ROLE_MAP[role] || "SYSTEM"
}

// ── Event enum guards ────────────────────────────────────────
// TokiDAPPEventType and TokiDAPPEventSeverity are Postgres enums —
// an unknown label raises 22P02, so unrecognised input is coerced
// to a valid member rather than passed through.

const VALID_EVENT_TYPES = new Set([
  "ORCHESTRATOR_CREATED", "ORCHESTRATOR_GREETED", "INTENT_CLASSIFIED",
  "DAG_BUILT", "NODE_STARTED", "NODE_COMPLETED", "NODE_FAILED",
  "NODE_RETRY", "NODE_SKIPPED", "APPROVAL_REQUESTED", "APPROVAL_APPROVED",
  "APPROVAL_REJECTED", "APPROVAL_EXPIRED", "BROADCAST_SENT",
  "LIFECYCLE_PHASE", "ERROR", "HEALING_ACTION", "WORKFLOW_COMPLETED",
])

const VALID_SEVERITIES = new Set(["DEBUG", "INFO", "WARN", "ERROR", "CRITICAL"])

export function coerceEventType(raw: unknown): string {
  const v = String(raw ?? "").toUpperCase()
  return VALID_EVENT_TYPES.has(v) ? v : "LIFECYCLE_PHASE"
}

export function coerceSeverity(raw: unknown): string {
  const v = String(raw ?? "").toUpperCase()
  return VALID_SEVERITIES.has(v) ? v : "INFO"
}

// ── Routes ───────────────────────────────────────────────────
