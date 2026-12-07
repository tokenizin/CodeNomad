import { execFile, spawn } from "node:child_process"
import { closeSync, mkdirSync, openSync, statSync } from "node:fs"
import { connect } from "node:net"
import os from "node:os"
import path from "node:path"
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

/** Log file shared by the log-tail endpoint and start-command output. */
export function sidecarLogPath(id: string): string {
  return path.join(process.cwd(), "logs", `${id}.log`)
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

export interface StartCommandSpec {
  command: string
  logPath: string
  /** Working directory; `~` and relative paths are resolved. Defaults to the server's. */
  cwd?: string
}

/** Expand a leading `~` and resolve relative paths against the server's cwd. */
export function resolveStartCwd(cwd: string): string {
  const trimmed = cwd.trim()
  if (trimmed === "~") return os.homedir()
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2))
  return path.resolve(trimmed)
}

function requireDirectory(dir: string) {
  let isDirectory = false
  try {
    isDirectory = statSync(dir).isDirectory()
  } catch {
    // reported below
  }
  if (!isDirectory) {
    throw new SideCarControlError("start_failed", `Working directory does not exist or is not a directory: ${dir}`)
  }
}

/**
 * Run `command` through the shell, detached so the SideCar outlives CodeNomad,
 * with output appended to `logPath`. Resolves once the port accepts
 * connections. A command that exits non-zero first fails fast; one that exits 0
 * (it daemonized, or handed off to another tool) keeps being waited on.
 */
export async function startCommandListener(port: number, spec: StartCommandSpec, timeoutMs: number): Promise<void> {
  if (process.platform === "win32") {
    throw new SideCarControlError("unsupported", "Start commands are not supported on Windows")
  }

  // Checked up front: spawn reports a bad cwd as ENOENT, which reads like a missing shell.
  const cwd = spec.cwd ? resolveStartCwd(spec.cwd) : undefined
  if (cwd) requireDirectory(cwd)

  mkdirSync(path.dirname(spec.logPath), { recursive: true })
  const logFd = openSync(spec.logPath, "a")
  let exit: { code: number | null; signal: NodeJS.Signals | null } | null = null
  let spawnError: Error | null = null
  try {
    const child = spawn("/bin/sh", ["-c", spec.command], { detached: true, stdio: ["ignore", logFd, logFd], ...(cwd ? { cwd } : {}) })
    child.once("exit", (code, signal) => {
      exit = { code, signal }
    })
    child.once("error", (error) => {
      spawnError = error
    })
    child.unref()
  } finally {
    // The child holds its own copy of the descriptor.
    closeSync(logFd)
  }

  const deadline = Date.now() + timeoutMs
  while (true) {
    if (await isPortOpen(port)) return
    if (spawnError) {
      throw new SideCarControlError("start_failed", `Could not run the start command: ${(spawnError as Error).message}`)
    }
    const finished = exit as { code: number | null; signal: NodeJS.Signals | null } | null
    if (finished && (finished.code !== 0 || finished.signal)) {
      const how = finished.signal ? `signal ${finished.signal}` : `exit code ${finished.code}`
      throw new SideCarControlError("start_failed", `The start command exited early (${how}); see ${spec.logPath}`)
    }
    if (Date.now() >= deadline) {
      throw new SideCarControlError(
        "start_failed",
        `Port ${port} did not open within ${Math.round(timeoutMs / 1000)}s of running the start command; see ${spec.logPath}`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

/**
 * Start a SideCar that is not running, using its start command. Already running
 * is a successful no-op (like stopping a stopped one), so a batch can include
 * either state. Unlike restart there is no supervisor grace period: nothing was
 * just killed, so a supervisor has nothing to relaunch.
 */
export async function startListener(port: number, spec: StartCommandSpec | undefined, timeoutMs = 20000): Promise<void> {
  if (await isPortOpen(port)) return
  if (!spec) {
    throw new SideCarControlError("no_start_command", `Nothing is listening on port ${port} and no start command is set`)
  }
  await startCommandListener(port, spec, timeoutMs)
}

export interface RestartOptions extends StopOptions {
  /** How long to wait for a supervisor to bring the port back, or for the start command to open it. */
  respawnMs?: number
  /**
   * With a start command, how long a supervisor gets to relaunch the process
   * on its own before the command is run. Avoids double-starting under launchd.
   */
  supervisorGraceMs?: number
  startCommand?: StartCommandSpec
}

/**
 * Stop the listener (if any) and bring it back. A supervisor (launchd
 * KeepAlive, pm2, ...) is given a short window first; if the port stays closed
 * and a start command is configured, that command is run. Without one, an
 * unsupervised process stays down and `not_respawned` is raised.
 */
export async function restartListener(port: number, options: RestartOptions = {}): Promise<void> {
  const respawnMs = options.respawnMs ?? 20000
  const spec = options.startCommand

  if (await isPortOpen(port)) {
    await stopListener(port, options)
    if (spec) {
      if (await waitForPort(port, true, options.supervisorGraceMs ?? 2500)) return
    } else if (await waitForPort(port, true, respawnMs)) {
      return
    } else {
      throw new SideCarControlError(
        "not_respawned",
        `Port ${port} did not come back within ${Math.round(respawnMs / 1000)}s; no supervisor restarted it and no start command is set`,
      )
    }
  } else if (!spec) {
    throw new SideCarControlError("not_running", `Nothing is listening on port ${port}`)
  }

  await startCommandListener(port, spec!, respawnMs)
}
