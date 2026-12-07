import type { Deps, LocalEngineConfig } from "./local-engine-types.js"
import type { SettingsService } from "../../settings/service.js"
import { findRustRunner } from "../../local-engine/rust-runner.js"
import fs from "fs"
import os from "os"
import path from "path"

export function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function readLocalEngineConfig(settings: SettingsService): LocalEngineConfig {
  let raw: Record<string, unknown> = {}
  try {
    const server = settings.getOwner("config", "server") as Record<string, unknown> | undefined
    const value = server?.localEngine
    if (value && typeof value === "object" && !Array.isArray(value)) raw = value as Record<string, unknown>
  } catch {
    /* fall back to env */
  }
  const extraRoots = Array.isArray(raw.extraRoots) ? raw.extraRoots.map(str).filter((v): v is string => Boolean(v)) : []
  return {
    playgroundRoot: str(raw.playgroundRoot) ?? str(process.env.CLAUDE_CODE_PLAYGROUND),
    // CLAUDE_CODE_ROSTER names the agent roster for this engine alone. OPENCODE_CONFIG is what OpenCode itself is
    // started with, and on the tunnel hosts that is a profile with no agents in it: used as the roster it left
    // Claude Code (Rust) without the Product Manager and every subagent.
    opencodeConfig: str(raw.opencodeConfig) ?? str(process.env.CLAUDE_CODE_ROSTER) ?? str(process.env.OPENCODE_CONFIG),
    extraRoots,
  }
}

function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : p
}

function findUpward(start: string, relative: string, levels = 6): string | null {
  let dir = path.resolve(start)
  for (let i = 0; i <= levels; i += 1) {
    const candidate = path.join(dir, relative)
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/** The NomadWorks agent catalog CodeNomad ships (CodeNomad/.opencode/opencode.jsonc). */
export function resolveOpencodeConfigPath(config: LocalEngineConfig): string | null {
  const explicit = config.opencodeConfig ? expandHome(config.opencodeConfig) : null
  if (explicit) return fs.existsSync(explicit) ? explicit : null
  const starworld = str(process.env.STARWORLD)
  if (starworld) {
    const candidate = path.join(starworld, "CodeNomad", ".opencode", "opencode.jsonc")
    if (fs.existsSync(candidate)) return candidate
  }
  return findUpward(process.cwd(), path.join(".opencode", "opencode.jsonc"))
}

/** build-your-own-claude-code checkout: configured, or next to the starworld repo, or in $HOME. */
export function resolvePlaygroundRoot(config: LocalEngineConfig): string | null {
  if (config.playgroundRoot) {
    const root = path.resolve(expandHome(config.playgroundRoot))
    return findRustRunner(root) ? root : null
  }
  const relative = path.join("0-claudecode", "build-your-own-claude-code")
  const candidates: string[] = []
  let dir = process.cwd()
  for (let i = 0; i < 5; i += 1) {
    dir = path.dirname(dir)
    candidates.push(path.join(dir, relative))
  }
  candidates.push(path.join(os.homedir(), relative))
  return candidates.find((candidate) => findRustRunner(candidate)) ?? null
}

// ---------------------------------------------------------------- workspace guard

export function realpath(p: string): string | null {
  try {
    return fs.realpathSync(p)
  } catch {
    return null
  }
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}

export function allowedRoots(deps: Pick<Deps, "workspaceManager">, config: LocalEngineConfig): string[] {
  const roots = [
    ...deps.workspaceManager.list().map((workspace) => workspace.path),
    ...(str(process.env.CLI_WORKSPACE_ROOT) ? [process.env.CLI_WORKSPACE_ROOT as string] : []),
    ...config.extraRoots.map(expandHome),
  ]
  return [...new Set(roots.map((root) => realpath(root)).filter((root): root is string => Boolean(root)))]
}

/** Returns the real path of cwd if it is inside an open workspace, else null. */
export function checkCwd(cwd: string, roots: string[]): string | null {
  const real = realpath(cwd)
  if (!real || !fs.statSync(real).isDirectory()) return null
  return roots.some((root) => isInside(root, real)) ? real : null
}

// ---------------------------------------------------------------- process helpers
