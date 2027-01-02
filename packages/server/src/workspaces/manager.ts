import path from "path"
import { spawnSync } from "child_process"
import { connect } from "net"
import { EventBus } from "../events/bus"
import type { SettingsService } from "../settings/service"
import type { BinaryResolver } from "../settings/binaries"
import { FileSystemBrowser } from "../filesystem/browser"
import { searchWorkspaceFiles, WorkspaceFileSearchOptions } from "../filesystem/search"
import { clearWorkspaceSearchCache } from "../filesystem/search-cache"
import { WorkspaceDescriptor, WorkspaceFileResponse, FileSystemEntry } from "../api-types"
import { WorkspaceRuntime, ProcessExitInfo } from "./runtime"
import { Logger } from "../logger"
import {
  buildOpencodeConfigContent,
  getCodeNomadPluginUrl,
  loadTunnelProfileContent,
  mergeOpencodeConfigLayers,
  resolveExistingOpencodeConfigContent,
} from "../opencode-plugin.js"
import {
  OPENCODE_SERVER_BASE_URL_ENV,
  buildOpencodeBasicAuthHeader,
  OPENCODE_SERVER_PASSWORD_ENV,
  OPENCODE_SERVER_USERNAME_ENV,
  resolveOpencodeServerAuth,
} from "./opencode-auth"
import { PreWriteGuard } from "./pre-write-guard"
import { LeaseManager } from "./lease-manager"
import { WorkspaceRegistry, defaultRegistryPath } from "./registry"

const STARTUP_STABILITY_DELAY_MS = 1500

interface WorkspaceManagerOptions {
  rootDir: string
  settings: SettingsService
  binaryResolver: BinaryResolver
  eventBus: EventBus
  logger: Logger
  getServerBaseUrl: () => string
  /** Optional CA bundle path to trust CodeNomad HTTPS certs. */
  nodeExtraCaCertsPath?: string
  /**
   * Durable workspace registry (TASK-2027-01-01-001). When omitted, a registry
   * is created at `registryPath` (defaulting to `<configBaseDir>/workspaces.yaml`).
   * Inject an existing instance in tests to control the on-disk location.
   */
  registry?: WorkspaceRegistry
  /** On-disk path for the workspace registry when `registry` is not injected. */
  registryPath?: string
  /**
   * The workspace runtime (process launcher). Injectable so tests can substitute
   * a fake launcher and avoid spawning a real OpenCode engine.
   */
  runtime?: WorkspaceRuntime
}

interface WorkspaceRecord extends WorkspaceDescriptor {}

export class WorkspaceManager {
  private readonly workspaces = new Map<string, WorkspaceRecord>()
  private readonly runtime: WorkspaceRuntime
  private readonly codeNomadPluginUrl: string
  private readonly opencodeAuth = new Map<string, { username: string; password: string; authorization: string }>()
  private readonly leaseManager: LeaseManager
  private readonly preWriteGuard: PreWriteGuard
  private readonly registry: WorkspaceRegistry

  constructor(private readonly options: WorkspaceManagerOptions) {
    this.runtime = options.runtime ?? new WorkspaceRuntime(this.options.eventBus, this.options.logger)
    this.codeNomadPluginUrl = getCodeNomadPluginUrl()
    
    // Initialize lease manager for FLWF protocol
    const repoRoot = options.rootDir
    this.leaseManager = new LeaseManager(repoRoot)
    this.preWriteGuard = new PreWriteGuard(this.leaseManager)

    // TASK-2027-01-01-001: durable registry so the live workspace set survives a
    // restart. Reloaded entries are status "stopped" (a persisted process is
    // never alive across a restart) and are NOT auto-launched — that is the
    // pre-warm flag's job. Missing/corrupt registry degrades to empty (AC-4).
    const registryPath = options.registryPath ?? defaultRegistryPath()
    this.registry = options.registry ?? new WorkspaceRegistry(registryPath, this.options.logger)
    this.registry.load()
    this.replayRegistry()
  }

  /**
   * Replay the durable registry into the live in-memory map after a reload, so a
   * restarted server lists the previously-known workspaces without re-launching
   * them. De-duplicates by resolved folder (mirrors `collapseDuplicateWorkspaces`)
   * and normalizes any persisted "ready"/"starting" status to "stopped".
   */
  private replayRegistry(): void {
    for (const descriptor of this.registry.toDescriptors()) {
      // Skip folders already present in the live map (e.g. a concurrent create
      // during boot); the live entry is the source of truth for those.
      if (this.findByFolder(descriptor.path)) {
        continue
      }
      this.workspaces.set(descriptor.id, { ...descriptor, status: "stopped" })
      this.options.logger.info(
        { workspaceId: descriptor.id, path: descriptor.path },
        "Restored workspace from persisted registry (stopped)",
      )
    }
  }

  /**
   * Get the pre-write guard for lease checking.
   */
  getPreWriteGuard(): PreWriteGuard {
    return this.preWriteGuard
  }

  /**
   * Get the lease manager.
   */
  getLeaseManager(): LeaseManager {
    return this.leaseManager
  }

  list(): WorkspaceDescriptor[] {
    return Array.from(this.workspaces.values())
  }

  findByFolder(folder: string): WorkspaceDescriptor | undefined {
    const normalizedFolder = path.resolve(folder)
    return this.list().find((workspace) => path.resolve(workspace.path) === normalizedFolder)
  }

  /** Start OpenCode for the default repo while the tunnel is idle so SSO landings skip cold boot. */
  async warmDefaultWorkspace(folder: string, name?: string): Promise<WorkspaceDescriptor | undefined> {
    const workspacePath = path.isAbsolute(folder) ? folder : path.resolve(this.options.rootDir, folder)
    const existing = this.findByFolder(workspacePath)
    if (existing) {
      if (existing.status === "ready" || existing.status === "starting") {
        this.options.logger.info({ workspaceId: existing.id, folder: workspacePath }, "Default workspace already warm")
        return existing
      }
      if (existing.status === "error") {
        this.options.logger.warn(
          { workspaceId: existing.id, folder: workspacePath, error: existing.error },
          "Replacing errored workspace during pre-warm",
        )
        await this.delete(existing.id)
        const workspaceName = name?.trim() || path.basename(workspacePath) || "workspace"
        return this.create(workspacePath, workspaceName)
      }
      this.options.logger.warn(
        { workspaceId: existing.id, folder: workspacePath, status: existing.status },
        "Skipping pre-warm; existing workspace is not healthy",
      )
      return existing
    }

    const workspaceName = name?.trim() || path.basename(workspacePath) || "workspace"
    this.options.logger.info({ folder: workspacePath, name: workspaceName }, "Pre-warming default workspace")
    return this.create(workspacePath, workspaceName)
  }

  get(id: string): WorkspaceDescriptor | undefined {
    return this.workspaces.get(id)
  }

  getInstancePort(id: string): number | undefined {
    return this.workspaces.get(id)?.port
  }

  getInstanceAuthorizationHeader(id: string): string | undefined {
    return this.opencodeAuth.get(id)?.authorization
  }

  listFiles(workspaceId: string, relativePath = "."): FileSystemEntry[] {
    const workspace = this.requireWorkspace(workspaceId)
    const browser = new FileSystemBrowser({ rootDir: workspace.path })
    return browser.list(relativePath)
  }

  searchFiles(workspaceId: string, query: string, options?: WorkspaceFileSearchOptions): FileSystemEntry[] {
    const workspace = this.requireWorkspace(workspaceId)
    return searchWorkspaceFiles(workspace.path, query, options)
  }

  readFile(workspaceId: string, relativePath: string, options?: { encoding?: "utf-8" | "base64" }): WorkspaceFileResponse {
    const workspace = this.requireWorkspace(workspaceId)
    const browser = new FileSystemBrowser({ rootDir: workspace.path })
    const encoding = options?.encoding ?? "utf-8"
    const contents = encoding === "base64" ? browser.readFileBase64(relativePath) : browser.readFile(relativePath)
    return {
      workspaceId,
      relativePath,
      contents,
      encoding,
    }
  }

  readFileInDirectory(workspaceId: string, directory: string, relativePath: string, options?: { encoding?: "utf-8" | "base64" }): WorkspaceFileResponse {
    this.requireWorkspace(workspaceId)
    const browser = new FileSystemBrowser({ rootDir: directory })
    const encoding = options?.encoding ?? "utf-8"
    const contents = encoding === "base64" ? browser.readFileBase64(relativePath) : browser.readFile(relativePath)
    return {
      workspaceId,
      relativePath,
      contents,
      encoding,
    }
  }

  writeFile(workspaceId: string, relativePath: string, contents: string): void {
    const workspace = this.requireWorkspace(workspaceId)
    
    // FLWF: Pre-write guard — check lease
    const decision = this.preWriteGuard.check(workspaceId, relativePath)
    if (decision.action === "BLOCK") {
      throw new Error(`Write blocked: ${decision.reason}`)
    }
    if (decision.action === "FORWARD") {
      throw new Error(`Write requires forward request to ${decision.to_session}: ${decision.reason}`)
    }
    
    const browser = new FileSystemBrowser({ rootDir: workspace.path })
    browser.writeFile(relativePath, contents)
  }

  writeFileBytes(workspaceId: string, relativePath: string, contents: Buffer): void {
    const workspace = this.requireWorkspace(workspaceId)
    
    // FLWF: Pre-write guard — check lease
    const decision = this.preWriteGuard.check(workspaceId, relativePath)
    if (decision.action === "BLOCK") {
      throw new Error(`Write blocked: ${decision.reason}`)
    }
    if (decision.action === "FORWARD") {
      throw new Error(`Write requires forward request to ${decision.to_session}: ${decision.reason}`)
    }
    
    const browser = new FileSystemBrowser({ rootDir: workspace.path })
    browser.writeFileBytes(relativePath, contents)
  }

  writeFileBytesInDirectory(workspaceId: string, directory: string, relativePath: string, contents: Buffer): void {
    this.requireWorkspace(workspaceId)
    
    // FLWF: Pre-write guard — check lease
    const decision = this.preWriteGuard.check(workspaceId, relativePath)
    if (decision.action === "BLOCK") {
      throw new Error(`Write blocked: ${decision.reason}`)
    }
    if (decision.action === "FORWARD") {
      throw new Error(`Write requires forward request to ${decision.to_session}: ${decision.reason}`)
    }
    
    const browser = new FileSystemBrowser({ rootDir: directory })
    browser.writeFileBytes(relativePath, contents)
  }

  writeFileInDirectory(workspaceId: string, directory: string, relativePath: string, contents: string): void {
    this.requireWorkspace(workspaceId)
    
    // FLWF: Pre-write guard — check lease
    const decision = this.preWriteGuard.check(workspaceId, relativePath)
    if (decision.action === "BLOCK") {
      throw new Error(`Write blocked: ${decision.reason}`)
    }
    if (decision.action === "FORWARD") {
      throw new Error(`Write requires forward request to ${decision.to_session}: ${decision.reason}`)
    }
    
    const browser = new FileSystemBrowser({ rootDir: directory })
    browser.writeFile(relativePath, contents)
  }

  listFilesInDirectory(workspaceId: string, directory: string, relativePath = "."): FileSystemEntry[] {
    this.requireWorkspace(workspaceId)
    const browser = new FileSystemBrowser({ rootDir: directory })
    return browser.list(relativePath)
  }

  async create(folder: string, name?: string, options?: { reuseId?: string }): Promise<WorkspaceDescriptor> {
    const workspacePath = path.isAbsolute(folder) ? folder : path.resolve(this.options.rootDir, folder)
    await this.collapseDuplicateWorkspaces(workspacePath)

    const existing = this.findByFolder(workspacePath)
    let reuseId: string | undefined
    if (existing) {
      if (existing.status === "ready" || existing.status === "starting") {
        this.options.logger.info({ workspaceId: existing.id, folder: workspacePath }, "Reusing existing workspace")
        return existing
      }
      if (existing.status === "error") {
        this.options.logger.warn(
          { workspaceId: existing.id, folder: workspacePath, error: existing.error },
          "Replacing errored workspace",
        )
        // Preserve the id so callers relaunching after a crash (e.g. the
        // frontend reconnection flow) don't end up with an orphaned record
        // under the old id and a disconnected duplicate under a new one.
        reuseId = existing.id
        await this.delete(existing.id)
      }
    }

    // SCR-2026-12-05-001 (T4): an explicit reuseId (from `restart`) preserves the
    // workspace id across a stop→relaunch so the UI's instance id stays valid.
    const id = options?.reuseId ?? reuseId ?? `${Date.now().toString(36)}`
    const binary = this.options.binaryResolver.resolveDefault()
    const resolvedBinaryPath = this.resolveBinaryPath(binary.path)
    clearWorkspaceSearchCache(workspacePath)

    this.options.logger.info({ workspaceId: id, folder: workspacePath, binary: resolvedBinaryPath }, "Creating workspace")

    const proxyPath = `/workspaces/${id}/instance`


    const descriptor: WorkspaceRecord = {
      id,
      path: workspacePath,
      name,
      status: "starting",
      proxyPath,
      binaryId: resolvedBinaryPath,
      binaryLabel: binary.label,
      binaryVersion: binary.version,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    this.workspaces.set(id, descriptor)

    // TASK-2027-01-01-001: make the new workspace durable immediately, so even a
    // workspace that fails to launch is recorded (as "starting", then "error").
    this.persistWorkspace(descriptor)

    this.options.eventBus.publish({ type: "workspace.created", workspace: descriptor })

    const serverConfig = this.options.settings.getOwner("config", "server")
    const envVars = (serverConfig as any)?.environmentVariables
    const userEnvironment = envVars && typeof envVars === "object" && !Array.isArray(envVars) ? (envVars as any) : {}
    const opencodeConfigContent = buildOpencodeConfigContent(
      mergeOpencodeConfigLayers(
        resolveExistingOpencodeConfigContent(userEnvironment),
        loadTunnelProfileContent(this.options.rootDir),
      ),
      this.codeNomadPluginUrl,
    )
    const serverBaseUrl = this.options.getServerBaseUrl()
    const normalizedServerBaseUrl = serverBaseUrl.replace(/\/+$/, "")

    const { username: opencodeUsername, password: opencodePassword } = resolveOpencodeServerAuth({
      userEnvironment,
      processEnv: process.env,
    })
    const authorization = buildOpencodeBasicAuthHeader({ username: opencodeUsername, password: opencodePassword })
    if (!authorization) {
      throw new Error("Failed to build OpenCode auth header")
    }
    this.opencodeAuth.set(id, { username: opencodeUsername, password: opencodePassword, authorization })

    const environment = {
      ...userEnvironment,
      OPENCODE_CONFIG_CONTENT: opencodeConfigContent,
      OPENCODE_EXPERIMENTAL_WORKSPACES: "true",
      CODENOMAD_INSTANCE_ID: id,
      CODENOMAD_BASE_URL: serverBaseUrl,
      ...(this.options.nodeExtraCaCertsPath ? { NODE_EXTRA_CA_CERTS: this.options.nodeExtraCaCertsPath } : {}),
      [OPENCODE_SERVER_BASE_URL_ENV]: `${normalizedServerBaseUrl}${proxyPath}`,
      [OPENCODE_SERVER_USERNAME_ENV]: opencodeUsername,
      [OPENCODE_SERVER_PASSWORD_ENV]: opencodePassword,
    }

    const logLevel = (serverConfig as any)?.logLevel

    try {
      const { pid, port, exitPromise, getLastOutput } = await this.runtime.launch({
        workspaceId: id,
        folder: workspacePath,
        binaryPath: resolvedBinaryPath,
        environment,
        logLevel,
        onExit: (info) => this.handleProcessExit(info.workspaceId, info),
      })

      const runtimeVersion = await this.waitForWorkspaceReadiness({ workspaceId: id, port, exitPromise, getLastOutput })
      if (runtimeVersion) {
        descriptor.binaryVersion = runtimeVersion
      }

      descriptor.pid = pid
      descriptor.port = port
      descriptor.status = "ready"
      descriptor.updatedAt = new Date().toISOString()
      this.persistWorkspace(descriptor)
      this.options.eventBus.publish({ type: "workspace.started", workspace: descriptor })
      this.options.logger.info({ workspaceId: id, port }, "Workspace ready")
      void this.warmInstanceInteractiveRoutes(id, port, workspacePath)
      return descriptor
    } catch (error) {
      descriptor.status = "error"
      descriptor.error = error instanceof Error ? error.message : String(error)
      descriptor.updatedAt = new Date().toISOString()
      this.persistWorkspace(descriptor)
      this.options.eventBus.publish({ type: "workspace.error", workspace: descriptor })
      this.options.logger.error({ workspaceId: id, err: error }, "Workspace failed to start")
      throw error
    }
  }

  async delete(id: string): Promise<WorkspaceDescriptor | undefined> {
    const workspace = this.workspaces.get(id)
    if (!workspace) return undefined

    this.options.logger.info({ workspaceId: id }, "Stopping workspace")
    const wasRunning = Boolean(workspace.pid)
    if (wasRunning) {
      await this.runtime.stop(id).catch((error) => {
        this.options.logger.warn({ workspaceId: id, err: error }, "Failed to stop workspace process cleanly")
      })
    }

    // FLWF: Release all leases for this workspace's sessions
    // Note: We don't have a direct workspace→session mapping here,
    // but the lease manager will clean up via stale heartbeat reaper.
    // For explicit cleanup, sessions should release their own leases on disconnect.

    this.workspaces.delete(id)
    this.opencodeAuth.delete(id)
    this.unpersistWorkspace(id)
    clearWorkspaceSearchCache(workspace.path)
    if (!wasRunning) {
      this.options.eventBus.publish({ type: "workspace.stopped", workspaceId: id })
    }
    return workspace
  }

  /**
   * Stop the workspace's engine process and relaunch it with the same id,
   * folder, and name. Used by `POST /api/model-sync/persist-and-reload`
   * (SCR-2026-12-05-001 T4) so a persisted config change takes effect: OpenCode
   * does not hot-reload `opencode.json`, so a restart is the reliable lever.
   *
   * Returns `undefined` when the workspace does not exist. The relaunch reuses
   * `create()` with `reuseId` so the UI's instance id stays valid across the
   * restart.
   */
  async restart(id: string): Promise<WorkspaceDescriptor | undefined> {
    const workspace = this.workspaces.get(id)
    if (!workspace) return undefined
    const folder = workspace.path
    const name = workspace.name
    this.options.logger.info({ workspaceId: id, folder }, "Restarting workspace (persist-and-reload)")
    await this.delete(id)
    return this.create(folder, name, { reuseId: id })
  }

  async shutdown() {
    this.options.logger.info("Shutting down all workspaces")

    const stopTasks: Array<Promise<void>> = []

    for (const [id, workspace] of this.workspaces) {
      if (!workspace.pid) {
        this.options.logger.debug({ workspaceId: id }, "Workspace already stopped")
        continue
      }

      this.options.logger.info({ workspaceId: id }, "Stopping workspace during shutdown")
      stopTasks.push(
        this.runtime.stop(id).catch((error) => {
          this.options.logger.error({ workspaceId: id, err: error }, "Failed to stop workspace during shutdown")
        }),
      )
    }

    if (stopTasks.length > 0) {
      await Promise.allSettled(stopTasks)
    }

    this.workspaces.clear()
    this.opencodeAuth.clear()
    this.options.logger.info("All workspaces cleared")
  }

  private requireWorkspace(id: string): WorkspaceRecord {
    const workspace = this.workspaces.get(id)
    if (!workspace) {
      throw new Error("Workspace not found")
    }
    return workspace
  }

  /**
   * TASK-2027-01-01-001: mirror a live workspace into the durable registry so it
   * survives a restart. Safe to call on every mutation (create/ready/error/exit);
   * it upserts by id and persists the durable subset only.
   */
  private persistWorkspace(descriptor: WorkspaceDescriptor): void {
    this.registry.upsert(descriptor)
  }

  /**
   * TASK-2027-01-01-001: remove a workspace from the durable registry on delete.
   */
  private unpersistWorkspace(id: string): void {
    this.registry.remove(id)
  }

  private resolveBinaryPath(identifier: string): string {
    if (!identifier) {
      return identifier
    }

    const looksLikePath = identifier.includes("/") || identifier.includes("\\") || identifier.startsWith(".")
    if (path.isAbsolute(identifier) || looksLikePath) {
      return identifier
    }

    const locator = process.platform === "win32" ? "where" : "which"

    try {
      const result = spawnSync(locator, [identifier], { encoding: "utf8" })
      if (result.status === 0 && result.stdout) {
        const candidates = result.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .filter((line) => !/^INFO:/i.test(line))

        if (candidates.length > 0) {
          const resolved = this.pickBinaryCandidate(candidates)
          this.options.logger.debug({ identifier, resolved, candidates }, "Resolved binary path from system PATH")
          return resolved
        }
      } else if (result.error) {
        this.options.logger.warn({ identifier, err: result.error }, "Failed to resolve binary path via locator command")
      }
    } catch (error) {
      this.options.logger.warn({ identifier, err: error }, "Failed to resolve binary path from system PATH")
    }

    return identifier
  }

  private pickBinaryCandidate(candidates: string[]): string {
    if (process.platform !== "win32") {
      return candidates[0] ?? ""
    }

    const extensionPreference = [".exe", ".cmd", ".bat", ".ps1"]

    for (const ext of extensionPreference) {
      const match = candidates.find((candidate) => candidate.toLowerCase().endsWith(ext))
      if (match) {
        return match
      }
    }

    return candidates[0] ?? ""
  }

  private async waitForWorkspaceReadiness(params: {
    workspaceId: string
    port: number
    exitPromise: Promise<ProcessExitInfo>
    getLastOutput: () => string
  }): Promise<string | undefined> {

    await Promise.race([
      this.waitForPortAvailability(params.port),
      params.exitPromise.then((info) => {
        throw this.buildStartupError(
          params.workspaceId,
          "exited before becoming ready",
          info,
          params.getLastOutput(),
        )
      }),
    ])

    const version = await this.waitForInstanceHealth(params)

    await Promise.race([
      this.delay(STARTUP_STABILITY_DELAY_MS),
      params.exitPromise.then((info) => {
        throw this.buildStartupError(
          params.workspaceId,
          "exited shortly after start",
          info,
          params.getLastOutput(),
        )
      }),
    ])

    return version
  }

  private async waitForInstanceHealth(params: {
    workspaceId: string
    port: number
    exitPromise: Promise<ProcessExitInfo>
    getLastOutput: () => string
  }): Promise<string | undefined> {
    const probeResult = await Promise.race([
      this.probeInstance(params.workspaceId, params.port),
      params.exitPromise.then((info) => {
        throw this.buildStartupError(
          params.workspaceId,
          "exited during health checks",
          info,
          params.getLastOutput(),
        )
      }),
    ])

    if (probeResult.ok) {
      return probeResult.version
    }

    const latestOutput = params.getLastOutput().trim()
    if (latestOutput) {
      throw new Error(latestOutput)
    }
    const reason = probeResult.reason ?? "Health check failed"
    throw new Error(`Workspace ${params.workspaceId} failed health check: ${reason}.`)
  }

  private async probeInstance(
    workspaceId: string,
    port: number,
  ): Promise<{ ok: boolean; reason?: string; version?: string }> {
    const url = `http://127.0.0.1:${port}/global/health`

    try {
      const headers: Record<string, string> = {}
      const authHeader = this.opencodeAuth.get(workspaceId)?.authorization
      if (authHeader) {
        headers["Authorization"] = authHeader
      }

      const response = await fetch(url, { headers })
      if (!response.ok) {
        const reason = `/global/health returned HTTP ${response.status}`
        this.options.logger.debug({ workspaceId, status: response.status }, "Health probe returned server error")
        return { ok: false, reason }
      }

      const payload = (await response.json().catch(() => null)) as null | { healthy?: unknown; version?: unknown }
      const healthy = payload?.healthy === true
      const version = typeof payload?.version === "string" ? payload.version.trim() : undefined

      if (!healthy) {
        const reason = "Instance reported unhealthy"
        this.options.logger.debug({ workspaceId, payload }, "Health probe returned unhealthy response")
        return { ok: false, reason }
      }

      return { ok: true, version: version || undefined }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.options.logger.debug({ workspaceId, err: error }, "Health probe failed")
      return { ok: false, reason }
    }
  }

  /** Prime slow OpenCode routes (agent/MCP/config/providers/files) so the UI does not hit them cold through Cloudflare. */
  private warmInstanceInteractiveRoutes(workspaceId: string, port: number, directory: string): Promise<void> {
    const authHeader = this.opencodeAuth.get(workspaceId)?.authorization
    const headers: Record<string, string> = authHeader ? { Authorization: authHeader } : {}
    const base = `http://127.0.0.1:${port}`
    const directoryQuery = `directory=${encodeURIComponent(directory)}`
    const routes = [
      "/agent",
      "/config",
      "/config/providers",
      "/mcp",
      "/project/current",
      "/lsp",
      "/provider",
      "/provider/auth",
      `/file?path=${encodeURIComponent(".")}&${directoryQuery}`,
      `/file/status?${directoryQuery}`,
    ]
    const startedAt = Date.now()

    return Promise.allSettled(
      routes.map(async (route) => {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 45_000)
        try {
          const response = await fetch(`${base}${route}`, { headers, signal: controller.signal })
          this.options.logger.debug({ workspaceId, route, status: response.status }, "Warm route completed")
        } finally {
          clearTimeout(timeout)
        }
      }),
    )
      .then((results) => {
        const failed = results.filter((result) => result.status === "rejected").length
        this.options.logger.info(
          { workspaceId, port, durationMs: Date.now() - startedAt, routes: routes.length, failed },
          "Interactive route warm-up finished",
        )
      })
      .catch((error) => {
        this.options.logger.warn({ workspaceId, err: error }, "Interactive route warm-up failed")
      })
  }

  private async collapseDuplicateWorkspaces(folder: string): Promise<void> {
    const normalizedFolder = path.resolve(folder)
    const matches = this.list().filter((workspace) => path.resolve(workspace.path) === normalizedFolder)
    if (matches.length <= 1) {
      return
    }

    const rank = (workspace: WorkspaceDescriptor): number => {
      if (workspace.status === "ready") return 3
      if (workspace.status === "starting") return 2
      return 1
    }

    const sorted = [...matches].sort((left, right) => rank(right) - rank(left))
    const keep = sorted[0]
    for (const workspace of sorted.slice(1)) {
      this.options.logger.warn(
        { workspaceId: workspace.id, keepId: keep.id, folder: normalizedFolder, status: workspace.status },
        "Removing duplicate workspace for folder",
      )
      await this.delete(workspace.id)
    }
  }

  private buildStartupError(
    workspaceId: string,
    phase: string,
    exitInfo: ProcessExitInfo,
    lastOutput: string,
  ): Error {
    const exitDetails = this.describeExit(exitInfo)
    const trimmedOutput = lastOutput.trim()
    const outputDetails = trimmedOutput ? ` Last output: ${trimmedOutput}` : ""
    return new Error(`Workspace ${workspaceId} ${phase} (${exitDetails}).${outputDetails}`)
  }

  private waitForPortAvailability(port: number, timeoutMs = 5000): Promise<void> {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs
      let settled = false
      let retryTimer: NodeJS.Timeout | null = null

      const cleanup = () => {
        settled = true
        if (retryTimer) {
          clearTimeout(retryTimer)
          retryTimer = null
        }
      }

      const tryConnect = () => {
        if (settled) {
          return
        }
        const socket = connect({ port, host: "127.0.0.1" }, () => {
          cleanup()
          socket.end()
          resolve()
        })
        socket.once("error", () => {
          socket.destroy()
          if (settled) {
            return
          }
          if (Date.now() >= deadline) {
            cleanup()
            reject(new Error(`Workspace port ${port} did not become ready within ${timeoutMs}ms`))
          } else {
            retryTimer = setTimeout(() => {
              retryTimer = null
              tryConnect()
            }, 100)
          }
        })
      }

      tryConnect()
    })
  }

  private delay(durationMs: number): Promise<void> {
    if (durationMs <= 0) {
      return Promise.resolve()
    }
    return new Promise((resolve) => setTimeout(resolve, durationMs))
  }

  private describeExit(info: ProcessExitInfo): string {
    if (info.signal) {
      return `signal ${info.signal}`
    }
    if (info.code !== null) {
      return `code ${info.code}`
    }
    return "unknown reason"
  }

  private handleProcessExit(workspaceId: string, info: { code: number | null; requested: boolean }) {
    const workspace = this.workspaces.get(workspaceId)
    if (!workspace) return

    this.opencodeAuth.delete(workspaceId)

    this.options.logger.info({ workspaceId, ...info }, "Workspace process exited")

    workspace.pid = undefined
    workspace.port = undefined
    workspace.updatedAt = new Date().toISOString()

    if (info.requested || info.code === 0) {
      workspace.status = "stopped"
      workspace.error = undefined
      this.options.eventBus.publish({ type: "workspace.stopped", workspaceId })
    } else {
      workspace.status = "error"
      workspace.error = `Process exited with code ${info.code}`
      this.options.eventBus.publish({ type: "workspace.error", workspace })
    }

    // TASK-2027-01-01-001: keep the durable status in sync with the live one so a
    // restart reflects the last observed state (stopped vs. error).
    this.persistWorkspace(workspace)
  }
}
