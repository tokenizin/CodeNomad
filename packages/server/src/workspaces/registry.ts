import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { parse as parseYaml, stringify as stringifyYaml } from "yaml"
import type { Logger } from "../logger"
import { WorkspaceDescriptor, WorkspaceStatus } from "../api-types"

/**
 * Durable workspace registry (TASK-2027-01-01-001, AC-1..AC-4).
 *
 * `WorkspaceManager` keeps the *live* set of workspaces in an in-memory Map,
 * which is lost on server restart. This module persists the *durable* subset of
 * each workspace (no runtime-only `pid`/`port`) to a YAML file so the set
 * survives restarts: a restarted server can list the workspaces again without
 * depending on `CODENOMAD_PREWARM_WORKSPACE` (which only relaunches the
 * default workspace, never restores the rest).
 *
 * The registry is deliberately a separate file (`workspaces.yaml`) from
 * `state.yaml` / `config.yaml` so it never collides with the existing
 * owner-bucket docs (`recentFolders`, `ui`, …) and can be owned end-to-end by
 * the workspace layer.
 *
 * Reloaded entries are always reported as `status: "stopped"`: a persisted
 * process is never alive across a restart, and the registry only makes
 * workspaces *visible* to the UI — it never relaunches them.
 */

/** On-disk filename for the durable registry, sibling to config.yaml/state.yaml. */
export const REGISTRY_FILENAME = "workspaces.yaml"

/** Durable subset of a {@link WorkspaceDescriptor} — everything except runtime-only fields. */
export interface PersistedWorkspace {
  id: string
  path: string
  name?: string
  status: WorkspaceStatus
  proxyPath: string
  binaryId: string
  binaryLabel: string
  binaryVersion?: string
  createdAt: string
  updatedAt: string
  error?: string
}

interface PersistedRegistryDoc {
  workspaces: PersistedWorkspace[]
}

function ensureTrailingNewline(content: string): string {
  if (!content) return "\n"
  return content.endsWith("\n") ? content : `${content}\n`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Default registry path: `<baseDir>/workspaces.yaml`, where baseDir is CodeNomad's config dir. */
export function defaultRegistryPath(baseDir?: string): string {
  const resolved = baseDir?.trim()
    ? path.resolve(baseDir)
    : path.join(os.homedir(), ".config", "codenomad")
  return path.join(resolved, REGISTRY_FILENAME)
}

/** Project a live descriptor onto its durable subset (drops pid/port, runtime-only error). */
function toPersistedWorkspace(descriptor: WorkspaceDescriptor): PersistedWorkspace {
  const out: PersistedWorkspace = {
    id: descriptor.id,
    path: descriptor.path,
    status: descriptor.status,
    proxyPath: descriptor.proxyPath,
    binaryId: descriptor.binaryId,
    binaryLabel: descriptor.binaryLabel,
    binaryVersion: descriptor.binaryVersion,
    createdAt: descriptor.createdAt,
    updatedAt: descriptor.updatedAt,
  }
  if (typeof descriptor.name === "string") {
    out.name = descriptor.name
  }
  // Only carry an error forward when it is the live status; a stopped/ready
  // workspace has no error to persist.
  if (descriptor.status === "error" && typeof descriptor.error === "string") {
    out.error = descriptor.error
  }
  return out
}

/** Coerce a persisted entry into a live descriptor with the process-dead status. */
function toDescriptor(entry: PersistedWorkspace): WorkspaceDescriptor {
  const descriptor: WorkspaceDescriptor = {
    id: entry.id,
    path: entry.path,
    status: "stopped",
    proxyPath: entry.proxyPath,
    binaryId: entry.binaryId,
    binaryLabel: entry.binaryLabel,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }
  if (typeof entry.name === "string") {
    descriptor.name = entry.name
  }
  if (typeof entry.binaryVersion === "string") {
    descriptor.binaryVersion = entry.binaryVersion
  }
  return descriptor
}

/** Validate a raw parsed YAML entry; returns null for anything non-conformant. */
function normalizeStoredEntry(value: unknown): PersistedWorkspace | null {
  if (!isPlainObject(value)) return null
  const id = typeof value.id === "string" ? value.id : undefined
  const filePath = typeof value.path === "string" ? value.path : undefined
  // id + path are the only hard requirements; without them we cannot re-key or
  // re-launch the workspace, so drop the entry entirely.
  if (!id || !filePath) return null

  const status: WorkspaceStatus =
    value.status === "starting" || value.status === "ready" || value.status === "error"
      ? value.status
      : "stopped"

  const proxyPath = typeof value.proxyPath === "string" ? value.proxyPath : `/workspaces/${id}/instance`
  const binaryId = typeof value.binaryId === "string" ? value.binaryId : ""
  const binaryLabel = typeof value.binaryLabel === "string" ? value.binaryLabel : ""
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : new Date(0).toISOString()
  const updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : createdAt

  const out: PersistedWorkspace = {
    id,
    path: filePath,
    status,
    proxyPath,
    binaryId,
    binaryLabel,
    createdAt,
    updatedAt,
  }
  if (typeof value.name === "string") out.name = value.name
  if (typeof value.binaryVersion === "string") out.binaryVersion = value.binaryVersion
  if (status === "error" && typeof value.error === "string") out.error = value.error
  return out
}

/**
 * Extract a workspace list from a parsed YAML doc, tolerating both the canonical
 * `{ workspaces: [...] }` shape and a bare top-level array.
 */
function extractWorkspaceList(parsed: unknown): PersistedWorkspace[] {
  let rawList: unknown
  if (Array.isArray(parsed)) {
    rawList = parsed
  } else if (isPlainObject(parsed) && Array.isArray(parsed.workspaces)) {
    rawList = parsed.workspaces
  } else {
    rawList = []
  }
  const out: PersistedWorkspace[] = []
  for (const entry of rawList as unknown[]) {
    const normalized = normalizeStoredEntry(entry)
    if (normalized) out.push(normalized)
  }
  return out
}

/**
 * Disk-backed durable registry for the live workspace set.
 *
 * Lifecycle:
 * - {@link load} reads the file once into an in-memory cache (graceful: missing
 *   or corrupt → empty cache + a warning, never a throw).
 * - {@link upsert} / {@link remove} mutate the cache and persist.
 * - {@link toDescriptors} projects the cache back into live descriptors (all
 *   `stopped`, since the registry never relaunches).
 */
export class WorkspaceRegistry {
  private cache = new Map<string, PersistedWorkspace>()
  private loaded = false

  constructor(
    private readonly filePath: string,
    private readonly logger: Logger,
  ) {}

  /** Read the persisted registry into memory. Idempotent; safe to call repeatedly. */
  load(): void {
    if (this.loaded) return
    this.loaded = true
    try {
      if (!fs.existsSync(this.filePath)) {
        this.cache = new Map()
        this.logger.info({ filePath: this.filePath }, "No persisted workspace registry; starting empty")
        return
      }
      const content = fs.readFileSync(this.filePath, "utf-8")
      const parsed = parseYaml(content)
      const entries = extractWorkspaceList(parsed)
      const next = new Map<string, PersistedWorkspace>()
      for (const entry of entries) {
        next.set(entry.id, entry)
      }
      this.cache = next
      this.logger.info(
        { filePath: this.filePath, count: this.cache.size },
        "Loaded persisted workspace registry",
      )
    } catch (error) {
      // Graceful degradation (AC-4): a corrupt registry must never crash boot.
      this.cache = new Map()
      this.logger.warn(
        { err: error, filePath: this.filePath },
        "Failed to load workspace registry; starting with an empty registry",
      )
    }
  }

  /** Project the (loaded) cache back into live descriptors, all status "stopped". */
  toDescriptors(): WorkspaceDescriptor[] {
    this.load()
    return Array.from(this.cache.values(), (entry) => toDescriptor(entry))
  }

  /** Record/replace a workspace in the durable registry and persist. */
  upsert(descriptor: WorkspaceDescriptor): void {
    this.load()
    this.cache.set(descriptor.id, toPersistedWorkspace(descriptor))
    this.persist()
  }

  /** Remove a workspace from the durable registry and persist. No-op if absent. */
  remove(id: string): void {
    this.load()
    if (!this.cache.delete(id)) return
    this.persist()
  }

  /** Current in-memory count (loads first). Primarily for diagnostics/tests. */
  size(): number {
    this.load()
    return this.cache.size
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const doc: PersistedRegistryDoc = { workspaces: Array.from(this.cache.values()) }
      fs.writeFileSync(this.filePath, ensureTrailingNewline(stringifyYaml(doc as unknown as object)), "utf-8")
    } catch (error) {
      // Persistence failure is non-fatal: the in-memory registry stays authoritative
      // for the current process; only cross-restart durability is lost.
      this.logger.warn({ err: error, filePath: this.filePath }, "Failed to persist workspace registry")
    }
  }
}
