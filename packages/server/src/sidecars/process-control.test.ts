import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
import { afterEach, describe, it } from "node:test"

import type { SideCar } from "../api-types"
import { SideCarManager } from "./manager"
import { findListeningPids, isPortOpen, parsePids, restartListener, SideCarControlError, stopListener } from "./process-control"

const children = new Set<ChildProcess>()

afterEach(() => {
  for (const child of children) {
    try {
      child.kill("SIGKILL")
    } catch {
      // already gone
    }
  }
  children.clear()
})

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
}

const LISTEN_SCRIPT = (port: number) =>
  `require("net").createServer().listen(${port}, "127.0.0.1", () => console.log("ready"))`

/** A plain, unsupervised listener process. */
async function startListener(port: number): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", LISTEN_SCRIPT(port)], { stdio: ["ignore", "pipe", "inherit"] })
  children.add(child)
  await waitUntil(() => isPortOpen(port), true)
  return child
}

/** A supervisor that relaunches its listener when it dies, like launchd KeepAlive. */
async function startSupervised(port: number): Promise<ChildProcess> {
  const supervisor = `
    const { spawn } = require("child_process")
    const run = () => spawn(process.execPath, ["-e", ${JSON.stringify(LISTEN_SCRIPT(port))}], { stdio: "ignore" }).once("exit", () => setTimeout(run, 300))
    run()
  `
  const child = spawn(process.execPath, ["-e", supervisor], { stdio: "ignore", detached: true })
  children.add(child)
  await waitUntil(() => isPortOpen(port), true)
  return child
}

async function waitUntil(check: () => Promise<boolean>, expected: boolean, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while ((await check()) !== expected) {
    if (Date.now() > deadline) throw new Error(`condition never became ${expected}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

describe("parsePids", () => {
  it("parses lsof -t output, ignoring blanks and duplicates", () => {
    assert.deepEqual(parsePids("123\n\n456\n123\nabc\n"), [123, 456])
  })
})

describe("stopListener", () => {
  it("terminates the process listening on the port", async () => {
    const port = await freePort()
    const child = await startListener(port)
    assert.deepEqual(await findListeningPids(port), [child.pid])

    await stopListener(port, { graceMs: 3000 })

    assert.equal(await isPortOpen(port), false)
  })

  it("is a no-op when nothing is listening", async () => {
    await stopListener(await freePort())
  })

  it("refuses to stop the CodeNomad server itself", async () => {
    const port = await freePort()
    const self = createServer()
    await new Promise<void>((resolve) => self.listen(port, "127.0.0.1", resolve))
    try {
      await assert.rejects(stopListener(port), (error: unknown) => {
        assert.ok(error instanceof SideCarControlError)
        assert.equal(error.code, "protected")
        return true
      })
      assert.equal(await isPortOpen(port), true, "own listener must be left alone")
    } finally {
      self.close()
    }
  })
})

describe("restartListener", () => {
  it("waits for a supervisor to bring the port back", async () => {
    const port = await freePort()
    await startSupervised(port)

    await restartListener(port, { graceMs: 3000, respawnMs: 8000 })

    assert.equal(await isPortOpen(port), true)
  })

  it("reports not_respawned when nothing restarts the process", async () => {
    const port = await freePort()
    await startListener(port)

    await assert.rejects(restartListener(port, { graceMs: 3000, respawnMs: 600 }), (error: unknown) => {
      assert.ok(error instanceof SideCarControlError)
      assert.equal(error.code, "not_respawned")
      return true
    })
    assert.equal(await isPortOpen(port), false, "the process was still stopped")
  })

  it("rejects when the port is not open", async () => {
    await assert.rejects(restartListener(await freePort()), (error: unknown) => {
      assert.ok(error instanceof SideCarControlError)
      assert.equal(error.code, "not_running")
      return true
    })
  })
})

describe("SideCarManager.control", () => {
  function createManager(records: Array<{ id: string; name: string; port: number }>) {
    const published: Array<{ type: string; sidecar?: SideCar }> = []
    const now = new Date().toISOString()
    const manager = new SideCarManager({
      settings: {
        getOwner: () => ({
          sidecars: records.map((record) => ({
            ...record,
            kind: "port",
            insecure: true,
            prefixMode: "strip",
            createdAt: now,
            updatedAt: now,
          })),
        }),
        mergePatchOwner: () => undefined,
      } as never,
      eventBus: { publish: (event: { type: string; sidecar?: SideCar }) => published.push(event) } as never,
      logger: { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined } as never,
    })
    return { manager, published }
  }

  it("stops each port once for SideCars that share it, and isolates failures", async () => {
    const port = await freePort()
    const child = await startListener(port)
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()))
    const { manager, published } = createManager([
      { id: "admin", name: "Admin", port },
      { id: "admin-sidecar", name: "Admin Sidecar", port },
    ])
    await manager.list()

    const results = await manager.control("stop", ["admin", "admin-sidecar", "missing", "admin"])

    assert.deepEqual(
      results.map((result) => [result.id, result.ok, result.status, result.code]),
      [
        ["admin", true, "stopped", undefined],
        ["admin-sidecar", true, "stopped", undefined],
        ["missing", false, "stopped", "not_found"],
      ],
    )
    await exited
    assert.ok(
      published.some((event) => event.type === "sidecar.updated" && event.sidecar?.status === "stopped"),
      "a status event must be published so the UI refreshes",
    )
  })

  it("reports a restart that nothing relaunched as a failure with the real status", async () => {
    const port = await freePort()
    await startListener(port)
    const { manager } = createManager([{ id: "solo", name: "Solo", port }])
    await manager.list()

    const [result] = await manager.control("restart", ["solo"])

    assert.equal(result?.ok, false)
    assert.equal(result?.code, "not_respawned")
    assert.equal(result?.status, "stopped")
  })
})
