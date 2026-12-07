import { execFile } from "node:child_process"
import { connect } from "node:net"
import { promisify } from "node:util"
import type { SideCarActionFailureCode } from "../api-types"

const execFileAsync = promisify(execFile)

const POLL_INTERVAL_MS = 200

export class SideCarControlError extends Error {
  constructor(
    readonly code: SideCarActionFailureCode,
    message: string,
  ) {
    super(message)
    this.name = "SideCarControlError"
  }
}

export function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" }, () => {
      socket.end()
      resolve(true)
    })
    socket.once("error", () => {
      socket.destroy()
      resolve(false)
    })
  })
}

async function waitForPort(port: number, open: boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (true) {
    if ((await isPortOpen(port)) === open) return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

/** PIDs listening on a local TCP port, found with `lsof` (macOS and Linux). */
export async function findListeningPids(port: number): Promise<number[]> {
  if (process.platform === "win32") {
    throw new SideCarControlError("unsupported", "Stopping SideCars is not supported on Windows")
  }

  try {
    const { stdout } = await execFileAsync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"])
    return parsePids(stdout)
  } catch (error) {
    const failure = error as Error & { code?: string | number; stdout?: string }
    if (failure.code === "ENOENT") {
      throw new SideCarControlError("unsupported", "`lsof` is required to stop SideCars but was not found")
    }
    // lsof exits 1 when nothing matches.
    if (failure.code === 1) return parsePids(failure.stdout ?? "")
    throw new SideCarControlError("failed", failure.message)
  }
}

export function parsePids(output: string): number[] {
  const pids = new Set<number>()
  for (const line of output.split("\n")) {
    const pid = Number.parseInt(line.trim(), 10)
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return Array.from(pids)
}

function signalAll(pids: number[], signal: NodeJS.Signals) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal)
    } catch (error) {
      // Already gone is fine; anything else (EPERM) surfaces when the port stays open.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
        throw new SideCarControlError("failed", `Could not signal process ${pid}: ${(error as Error).message}`)
      }
    }
  }
}

export interface StopOptions {
  /** How long to wait after SIGTERM before escalating to SIGKILL. */
  graceMs?: number
  /** How long to wait for the port to close after SIGKILL. */
  killWaitMs?: number
}

/**
 * Stop whatever is listening on `port`. Refuses to touch the CodeNomad server
 * itself. Resolves once the port no longer accepts connections.
 */
export async function stopListener(port: number, options: StopOptions = {}): Promise<void> {
  const graceMs = options.graceMs ?? 5000
  const killWaitMs = options.killWaitMs ?? 3000

  const pids = await findListeningPids(port)
  if (pids.length === 0) {
    if (!(await isPortOpen(port))) return
    throw new SideCarControlError("no_process", `Port ${port} is open but no owned process was found listening on it`)
  }

  const protectedPids = new Set([process.pid, process.ppid])
  if (pids.some((pid) => protectedPids.has(pid))) {
    throw new SideCarControlError("protected", `Port ${port} is served by the CodeNomad server itself`)
  }

  signalAll(pids, "SIGTERM")
  if (await waitForPort(port, false, graceMs)) return

  signalAll(pids, "SIGKILL")
  if (await waitForPort(port, false, killWaitMs)) return

  throw new SideCarControlError("failed", `Port ${port} is still open after SIGKILL`)
}

export interface RestartOptions extends StopOptions {
  /** How long to wait for a supervisor to bring the port back. */
  respawnMs?: number
}

/**
 * Stop the listener and wait for its supervisor (launchd KeepAlive, pm2, ...)
 * to bring it back. CodeNomad does not know how to launch a SideCar itself, so
 * an unsupervised process stays down and `not_respawned` is raised.
 */
export async function restartListener(port: number, options: RestartOptions = {}): Promise<void> {
  const respawnMs = options.respawnMs ?? 20000

  if (!(await isPortOpen(port))) {
    throw new SideCarControlError("not_running", `Nothing is listening on port ${port}`)
  }

  await stopListener(port, options)

  if (!(await waitForPort(port, true, respawnMs))) {
    throw new SideCarControlError(
      "not_respawned",
      `Port ${port} did not come back within ${Math.round(respawnMs / 1000)}s; no supervisor restarted it`,
    )
  }
}
