import { existsSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { configHome } from "./sync-store"

/**
 * Find opencode.json by searching upward from process.cwd() and from the
 * compiled server directory. Returns the first match or null.
 *
 * SCR-2026-12-05-001 (T4): a workspace-local `opencode.json` at the workspace
 * root is the preferred persistence target, because it is the file the running
 * engine actually loads for that workspace. `~/starworld/opencode.json` and the
 * compiled-server ancestors are fallbacks only (TECH_NOTES §2 Q2, R3). The
 * workspace root defaults to `process.cwd()` and may be overridden (for tests
 * and for the `persist-and-reload` route).
 */
// ESM module: __dirname doesn't exist here
const MODULE_DIR = dirname(fileURLToPath(import.meta.url))

export function findOpencodeJson(workspaceRoot: string = process.cwd()): string | null {
  const searchDirs = [
    // Workspace-local preference (T4): checked first, but only returned when it
    // actually exists — otherwise we fall through to the shared fallbacks.
    workspaceRoot,
    join(configHome(), "starworld"),
    // From compiled JS: dist/model-sync/service.js → go up 5 levels to starworld root
    join(MODULE_DIR, "..", "..", "..", "..", ".."),
    join(MODULE_DIR, "..", "..", "..", "..", "..", ".."),
  ]
  for (const dir of searchDirs) {
    const candidate = join(dir, "opencode.json")
    if (existsSync(candidate)) return candidate
  }
  return null
}
