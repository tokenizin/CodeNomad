import { LocalEngineStore } from "../../local-engine/store.js"
import type { SettingsService } from "../../settings/service.js"
import type { StarGuardJwtHandler } from "../../auth/starguard-jwt.js"
import type { WorkspaceManager } from "../../workspaces/manager.js"
import { z } from "zod"

export type LocalEngineConfig = {
  playgroundRoot?: string
  opencodeConfig?: string
  extraRoots: string[]
}

export type Deps = {
  settings: SettingsService
  workspaceManager: WorkspaceManager
  /** Defaults to a store in the settings data folder. */
  store?: LocalEngineStore
  /**
   * SCR-2026-12-05-001 (T5): used by `GET /api/local-engine/providers` to
   * verify the caller's JWT and decide whether to redact secret fields. When
   * omitted (no auth secret configured), every caller is treated as an owner
   * (legacy single-owner behaviour via `isOwnerIdentity`).
   */
  starGuardJwtHandler?: StarGuardJwtHandler
}

const UploadSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  mime: z.string().trim().max(100).optional(),
  /** base64 file contents (no data: prefix). */
  data: z.string().min(1),
})

const ModelSchema = z.object({ providerId: z.string(), modelId: z.string() })

export const RunSchema = z
  .object({
    /** Ignored: Claude Code (Rust) is the only engine. Accepted for older UIs. */
    engine: z.string().optional(),
    prompt: z.string().default(""),
    cwd: z.string().trim().min(1).optional(),
    /** CodeNomad session id; keys the saved history. */
    sessionKey: z.string().trim().min(1).max(200).optional(),
    agent: z.string().trim().min(1).max(64).optional(),
    /** Model id from the agent's catalog. */
    model: z.string().trim().min(1).max(200).optional(),
    /** The "Thinking" option picked for the model (off, on, low, medium, high); nothing = the model's default. */
    variant: z.string().trim().min(1).max(32).optional(),
    /** Pasted files (images, etc.) sent inline. */
    uploads: z.array(UploadSchema).max(20).optional().default([]),
    /** Ids the UI already shows, so saved history lines up with them on reload. */
    messageIds: z.object({ user: z.string().max(100), assistant: z.string().max(100) }).optional(),
    /** What to show for the user message in history (defaults to prompt). */
    displayText: z.string().optional(),
    /** Names of attachments the user added (for history). */
    attachmentNames: z.array(z.string().max(200)).max(50).optional(),
    jsonl: z.boolean().optional().default(true),
    persist: z.boolean().optional().default(false),
  })
  .refine((body) => body.prompt.trim().length > 0 || body.uploads.length > 0, { message: "prompt is required" })

export const QuestionReplySchema = z.object({
  sessionKey: z.string().trim().min(1).max(200),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  answers: z.array(z.array(z.string().max(2000)).max(50)).max(50).optional(),
  dismissed: z.boolean().optional(),
})
export const PermissionReplySchema = z.object({
  sessionKey: z.string().trim().min(1).max(200),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  reply: z.enum(["once", "always", "reject"]),
})
export const SessionKeySchema = z.object({ sessionKey: z.string().trim().min(1).max(200) })
export const CreateSessionSchema = z.object({
  folder: z.string().trim().min(1),
  title: z.string().max(200).optional(),
  agent: z.string().max(64).optional(),
  model: ModelSchema.optional(),
})
export const PatchSessionSchema = z.object({
  title: z.string().max(200).optional(),
  agent: z.string().max(64).optional(),
  model: ModelSchema.optional(),
})
export const ForkSchema = z.object({ messageId: z.string().max(200).optional(), folder: z.string().trim().min(1).optional() })
export const MessageIdSchema = z.object({ messageId: z.string().min(1).max(200) })
export const CopySchema = z.object({ to: z.string().min(1).max(200), beforeMessageId: z.string().max(200).optional() })

export const KILL_GRACE_MS = 5000
/** The agent picker's entry for the full agent; it means "no --agent". */
export const FULL_AGENT = "claude-code"
/**
 * Status for "the Rust agent isn't set up or failed". Not 502/503: CodeNomad's
 * UI reads those as a tunnel outage and pauses all API calls.
 */
export const AGENT_FAILED = 424
/** Pasted screenshots are large once base64-encoded. */
export const RUN_BODY_LIMIT = 40 * 1024 * 1024
export const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"])
/** Earlier turns passed to the agent (newest kept). */
export const HISTORY_CHARS = 48_000

// ---------------------------------------------------------------- config
