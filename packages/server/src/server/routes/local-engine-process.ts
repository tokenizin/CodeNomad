import type { ChildProcess } from "child_process"
import { KILL_GRACE_MS } from "./local-engine-types.js"
import fs from "fs"
import os from "os"
import path from "path"
import { str } from "./local-engine-config.js"

export const activeRuns = new Map<string, ChildProcess>()
/** Per running session: the directory the agent watches for `stop-<task_id>` markers (stopping one delegated task). */
export const controlDirs = new Map<string, string>()

/**
 * SCR-2026-12-05-001 (T4): observable for the `persist-and-reload` route's R4
 * safety check. Returns the number of in-flight agent runs across all
 * workspaces. A non-zero count means a restart would drop those sessions, so
 * the route must refuse (or queue) until they finish.
 */
export function activeRunCount(): number {
  return activeRuns.size
}

export function stopChild(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill("SIGTERM")
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
  }, KILL_GRACE_MS)
  timer.unref?.()
}

/**
 * Env for the agent. Session markers of an enclosing Claude Code terminal
 * (if CodeNomad was started from one) are not passed on.
 */
const INHERITED_SESSION_VARS = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_ENTRYPOINT"]

/**
 * launchd and desktop launches give CodeNomad a minimal PATH (/usr/bin:/bin:…),
 * so your_program.sh can't find cargo. Add the usual tool folders that exist.
 */
export function withToolPaths(currentPath: string | undefined, home = os.homedir()): string {
  const parts = (currentPath ?? "").split(path.delimiter).filter(Boolean)
  const extra = [
    path.join(home, ".cargo", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".bun", "bin"),
  ].filter((dir) => !parts.includes(dir) && fs.existsSync(dir))
  return [...parts, ...extra].join(path.delimiter)
}

export function agentEnv(root: string, opencodeConfig: string | null): NodeJS.ProcessEnv {
  const starworld = str(process.env.STARWORLD) ?? str(process.env.CLI_WORKSPACE_ROOT)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: withToolPaths(process.env.PATH),
    ...(starworld ? { STARWORLD: starworld } : {}),
    CLAUDE_CODE_PLAYGROUND: root,
    ...(opencodeConfig ? { OPENCODE_CONFIG: opencodeConfig } : {}),
    NOMAD_AGENTS: process.env.NOMAD_AGENTS || "opencode",
  }
  for (const name of INHERITED_SESSION_VARS) delete env[name]
  return env
}
