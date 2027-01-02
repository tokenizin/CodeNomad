/**
 * TASK-2027-01-01-001 — durable workspace registry.
 *
 * Verifies that `WorkspaceManager` now persists its live workspace set to a
 * YAML registry and reloads it on boot, so workspaces survive a restart
 * without depending on `CODENOMAD_PREWARM_WORKSPACE`.
 *
 * Two layers:
 *  - `WorkspaceRegistry` unit tests: on-disk round-trip + graceful degradation.
 *  - `WorkspaceManager` integration tests: create → persist → (reload) → delete,
 *    driven through a fake `WorkspaceRuntime` that serves a real `/global/health`
 *    endpoint so `create()` reaches "ready" without spawning OpenCode.
 */
import { afterAll, describe, expect, test } from "bun:test"
import http from "node:http"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"

import { WorkspaceManager } from "../manager"
import { WorkspaceRegistry, defaultRegistryPath, REGISTRY_FILENAME } from "../registry"
import { EventBus } from "../../events/bus"
import { createLogger } from "../../logger"
import { SettingsService } from "../../settings/service"
import { BinaryResolver } from "../../settings/binaries"
import { resolveConfigLocation } from "../../config/location"
import type { ProcessExitInfo } from "../runtime"
import type { Logger } from "../../logger"

const quietLogger = createLogger({ level: "error", component: "test" }) as Logger

// ─── Helpers ───────────────────────────────────────────────────────────────────

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return dir
}

/**
 * A minimal `WorkspaceRuntime` stand-in. `launch()` stands up a real HTTP server
 * on an ephemeral port that answers `/global/health` with a healthy payload, so
 * `WorkspaceManager.waitForWorkspaceReadiness` resolves and `create()` reaches
 * "ready" without spawning a real OpenCode engine. `stop()` closes the server.
 */
class FakeWorkspaceRuntime {
  private readonly servers = new Map<string, http.Server>()

  async launch(options: {
    workspaceId: string
    folder: string
    binaryPath: string
    environment?: Record<string, string>
    logLevel?: string
    onExit?: (info: ProcessExitInfo) => void
  }): Promise<{ pid: number; port: number; exitPromise: Promise<ProcessExitInfo>; getLastOutput: () => string }> {
    const workspaceId = options.workspaceId
    const server = http.createServer((req, res) => {
      const route = (req.url ?? "").split("?")[0]
      res.writeHead(200, { "Content-Type": "application/json" })
      if (route === "/global/health") {
        res.end(JSON.stringify({ healthy: true, version: "1.2.3-fake" }))
      } else {
        res.end("{}")
      }
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
    const port = (server.address() as AddressInfo).port
    this.servers.set(workspaceId, server)

    // Never resolves until stop(); the manager only races it against readiness.
    const exitPromise = new Promise<ProcessExitInfo>(() => {})
    return {
      pid: 12345,
      port,
      exitPromise,
      getLastOutput: () => "fake workspace output",
    }
  }

  async stop(workspaceId: string): Promise<void> {
    const server = this.servers.get(workspaceId)
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
    this.servers.delete(workspaceId)
  }

  async closeAll(): Promise<void> {
    await Promise.all(
      Array.from(this.servers.values()).map((server) =>
        new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    )
    this.servers.clear()
  }
}

/** Build a real `WorkspaceManager` wired to a temp config dir + injected fake runtime. */
function buildManager(opts: {
  configDir: string
  registryPath: string
  runtime: FakeWorkspaceRuntime
  rootDir?: string
}): WorkspaceManager {
  const location = resolveConfigLocation(path.join(opts.configDir, "config.yaml"))
  const eventBus = new EventBus(quietLogger)
  const settings = new SettingsService(location, eventBus, quietLogger)
  const binaryResolver = new BinaryResolver(settings)
  return new WorkspaceManager({
    rootDir: opts.rootDir ?? opts.configDir,
    settings,
    binaryResolver,
    eventBus,
    logger: quietLogger,
    getServerBaseUrl: () => "http://127.0.0.1:9940",
    registryPath: opts.registryPath,
    // Cast: the fake matches the runtime surface the manager actually uses
    // (launch/stop); it intentionally omits the real spawn machinery.
    runtime: opts.runtime as unknown as import("../runtime").WorkspaceRuntime,
  })
}

// ─── WorkspaceRegistry (unit) ──────────────────────────────────────────────────

describe("WorkspaceRegistry (on-disk durable store)", () => {
  test("missing file: load() does not throw and yields an empty registry (AC-4)", () => {
    const dir = makeTempDir("registry-missing-")
    const registry = new WorkspaceRegistry(path.join(dir, REGISTRY_FILENAME), quietLogger)
    // No throw, empty result.
    expect(() => registry.load()).not.toThrow()
    expect(registry.size()).toBe(0)
    expect(registry.toDescriptors()).toEqual([])
    expect(fs.existsSync(path.join(dir, REGISTRY_FILENAME))).toBe(false)
  })

  test("create → persist → reload → list round-trips through disk (AC-1 / AC-2)", () => {
    const dir = makeTempDir("registry-roundtrip-")
    const filePath = path.join(dir, REGISTRY_FILENAME)
    const logger = quietLogger

    // Producer: upsert a workspace.
    const producer = new WorkspaceRegistry(filePath, logger)
    const now = new Date().toISOString()
    producer.upsert({
      id: "abc123",
      path: "/tmp/some/repo",
      name: "some",
      status: "ready",
      proxyPath: "/workspaces/abc123/instance",
      binaryId: "opencode",
      binaryLabel: "opencode",
      createdAt: now,
      updatedAt: now,
    })

    // The file must exist and contain the durable fields.
    expect(fs.existsSync(filePath)).toBe(true)
    const onDisk = fs.readFileSync(filePath, "utf-8")
    expect(onDisk).toContain("abc123")
    expect(onDisk).toContain("/tmp/some/repo")
    expect(onDisk).toContain("some")

    // Consumer: a fresh registry reloads it from disk.
    const consumer = new WorkspaceRegistry(filePath, logger)
    const descriptors = consumer.toDescriptors()
    expect(descriptors).toHaveLength(1)
    expect(descriptors[0]?.id).toBe("abc123")
    expect(descriptors[0]?.path).toBe("/tmp/some/repo")
    expect(descriptors[0]?.name).toBe("some")
    // A persisted process is never alive across a restart → "stopped".
    expect(descriptors[0]?.status).toBe("stopped")
  })

  test("delete → unpersist removes the entry from disk (AC-3)", () => {
    const dir = makeTempDir("registry-delete-")
    const filePath = path.join(dir, REGISTRY_FILENAME)
    const logger = quietLogger

    const producer = new WorkspaceRegistry(filePath, logger)
    const now = new Date().toISOString()
    producer.upsert({
      id: "delme",
      path: "/tmp/del",
      status: "ready",
      proxyPath: "/workspaces/delme/instance",
      binaryId: "opencode",
      binaryLabel: "opencode",
      createdAt: now,
      updatedAt: now,
    })
    expect(fs.existsSync(filePath)).toBe(true)
    expect(producer.size()).toBe(1)

    producer.remove("delme")
    expect(producer.size()).toBe(0)
    // A fresh registry sees the deletion.
    const consumer = new WorkspaceRegistry(filePath, logger)
    expect(consumer.toDescriptors()).toEqual([])
  })

  test("corrupt file: load() does not throw and yields an empty registry (AC-4)", () => {
    const dir = makeTempDir("registry-corrupt-")
    const filePath = path.join(dir, REGISTRY_FILENAME)
    fs.writeFileSync(filePath, ": : this is not: valid: yaml: [[[", "utf-8")

    const registry = new WorkspaceRegistry(filePath, quietLogger)
    expect(() => registry.load()).not.toThrow()
    expect(registry.size()).toBe(0)
    expect(registry.toDescriptors()).toEqual([])
  })

  test("malformed entries (missing id/path) are dropped on load (graceful)", () => {
    const dir = makeTempDir("registry-bad-entries-")
    const filePath = path.join(dir, REGISTRY_FILENAME)
    // A mix of a valid entry and junk — the valid one survives, junk is dropped.
    fs.writeFileSync(
      filePath,
      [
        "workspaces:",
        "  - id: good",
        "    path: /tmp/good",
        "    status: ready",
        "    proxyPath: /workspaces/good/instance",
        "    binaryId: opencode",
        "    binaryLabel: opencode",
        "    createdAt: 2020-01-01T00:00:00.000Z",
        "    updatedAt: 2020-01-01T00:00:00.000Z",
        "  - id: no-path",
        "  - { id: no-path-2, path: '' }",
        "  - not-an-object",
      ].join("\n"),
      "utf-8",
    )

    const registry = new WorkspaceRegistry(filePath, quietLogger)
    registry.load()
    const descriptors = registry.toDescriptors()
    expect(descriptors).toHaveLength(1)
    expect(descriptors[0]?.id).toBe("good")
  })

  test("defaultRegistryPath anchors under a base dir", () => {
    const p = defaultRegistryPath("/some/base")
    expect(path.basename(p)).toBe(REGISTRY_FILENAME)
    expect(p).toBe(path.join("/some/base", REGISTRY_FILENAME))
  })
})

// ─── WorkspaceManager (integration, fake runtime) ──────────────────────────────

describe("WorkspaceManager durable registry (integration)", () => {
  const configDir = makeTempDir("manager-config-")
  const rootDir = makeTempDir("manager-root-")
  const registryPath = path.join(configDir, REGISTRY_FILENAME)
  const runtimes: FakeWorkspaceRuntime[] = []

  afterAll(async () => {
    await Promise.all(runtimes.map((runtime) => runtime.closeAll()))
  })

  test("AC-1: create() persists the workspace to the registry file", async () => {
    const runtime = new FakeWorkspaceRuntime()
    runtimes.push(runtime)
    const manager = buildManager({ configDir, registryPath, runtime, rootDir })

    // Fresh start: nothing persisted yet.
    expect(fs.existsSync(registryPath)).toBe(false)

    const created = await manager.create(path.join(rootDir, "proj"), "proj")
    expect(created.status).toBe("ready")

    // The registry file now exists and carries the durable fields.
    expect(fs.existsSync(registryPath)).toBe(true)
    const onDisk = fs.readFileSync(registryPath, "utf-8")
    expect(onDisk).toContain(created.id)
    expect(onDisk).toContain(created.path)
    expect(onDisk).toContain("proj")
    expect(onDisk).toContain("ready")

    // Live view agrees.
    expect(manager.list().find((ws) => ws.id === created.id)?.status).toBe("ready")
  })

  test("AC-2: after restart (new manager, same registry) the workspace is listed as stopped", async () => {
    // Isolated registry shared by producer and consumer so the restart is clean.
    const acConfigDir = makeTempDir("manager-config-2-")
    const acRegistryPath = path.join(acConfigDir, REGISTRY_FILENAME)

    // Producer: create a workspace and persist it.
    const producerRuntime = new FakeWorkspaceRuntime()
    runtimes.push(producerRuntime)
    const producer = buildManager({ configDir: acConfigDir, registryPath: acRegistryPath, runtime: producerRuntime, rootDir })
    const created = await producer.create(path.join(rootDir, "persisted"), "persisted")
    expect(created.status).toBe("ready")

    // Restart simulation: Prewarm is explicitly OFF. A fresh manager must still
    // list the persisted workspace purely from the registry, status "stopped".
    process.env.CODENOMAD_PREWARM_WORKSPACE = "false"
    const consumerRuntime = new FakeWorkspaceRuntime()
    runtimes.push(consumerRuntime)
    const consumer = buildManager({ configDir: acConfigDir, registryPath: acRegistryPath, runtime: consumerRuntime, rootDir })

    const listed = consumer.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.id).toBe(created.id)
    expect(listed[0]?.path).toBe(created.path)
    // Reloaded workspaces are never live → "stopped", regardless of pre-warm.
    expect(listed[0]?.status).toBe("stopped")
  })

  test("AC-3: delete() unpersists the workspace from the registry file", async () => {
    const acConfigDir = makeTempDir("manager-config-3-")
    const acRegistryPath = path.join(acConfigDir, REGISTRY_FILENAME)
    const runtime = new FakeWorkspaceRuntime()
    runtimes.push(runtime)
    const manager = buildManager({ configDir: acConfigDir, registryPath: acRegistryPath, runtime, rootDir })

    const created = await manager.create(path.join(rootDir, "to-delete"), "to-delete")
    expect(fs.existsSync(acRegistryPath)).toBe(true)
    expect(manager.list().find((ws) => ws.id === created.id)).toBeDefined()

    await manager.delete(created.id)

    // Live view is empty...
    expect(manager.list()).toEqual([])
    // ...and a fresh registry reload confirms it is gone from disk.
    const consumer = new WorkspaceRegistry(acRegistryPath, quietLogger)
    expect(consumer.toDescriptors()).toEqual([])
  })

  test("AC-4: a corrupt registry file does not crash the manager boot", async () => {
    const corruptDir = makeTempDir("manager-corrupt-")
    const corruptRegistryPath = path.join(corruptDir, REGISTRY_FILENAME)
    fs.writeFileSync(corruptRegistryPath, "::: not valid yaml [[[", "utf-8")

    const runtime = new FakeWorkspaceRuntime()
    runtimes.push(runtime)
    // Construction must not throw even though the registry is corrupt.
    let manager: WorkspaceManager | undefined
    expect(() => {
      manager = buildManager({ configDir: corruptDir, registryPath: corruptRegistryPath, runtime, rootDir })
    }).not.toThrow()

    // Booted with an empty map (graceful degradation).
    expect(manager?.list()).toEqual([])
  })

  test("AC-4: a missing registry file does not crash the manager boot", async () => {
    const cleanDir = makeTempDir("manager-clean-")
    const missingRegistryPath = path.join(cleanDir, REGISTRY_FILENAME)
    expect(fs.existsSync(missingRegistryPath)).toBe(false)

    const runtime = new FakeWorkspaceRuntime()
    runtimes.push(runtime)
    let manager: WorkspaceManager | undefined
    expect(() => {
      manager = buildManager({ configDir: cleanDir, registryPath: missingRegistryPath, runtime, rootDir })
    }).not.toThrow()
    expect(manager?.list()).toEqual([])
  })
})
