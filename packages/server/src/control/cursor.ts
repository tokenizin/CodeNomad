/**
 * Cursor keeps one folder per project it opened, with the project's path in `workspace.json`. Its conversations are in
 * a private database whose layout changes, so only where it works and when is read; what it changed comes from git.
 */
import { promises as fsp } from "fs"
import os from "os"
import path from "path"
import { fileURLToPath } from "url"

const MAX_AGE_MS = 7 * 24 * 3_600_000

export const cursorStorage = (home = os.homedir()) =>
  [
    path.join(home, "Library/Application Support/Cursor/User/workspaceStorage"),
    path.join(process.env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config"), "Cursor/User/workspaceStorage"),
    path.join(process.env.APPDATA?.trim() || path.join(home, "AppData/Roaming"), "Cursor/User/workspaceStorage"),
  ]

/** Local projects Cursor used lately, with the last time. Null when Cursor is not on this machine. */
export async function readCursorProjects(roots = cursorStorage(), now = Date.now()): Promise<Map<string, number> | null> {
  const projects = new Map<string, number>()
  let found = false
  for (const root of roots) {
    const names = await fsp.readdir(root).catch(() => null)
    if (!names) continue
    found = true
    await Promise.all(
      names.map(async (name) => {
        try {
          const { folder } = JSON.parse(await fsp.readFile(path.join(root, name, "workspace.json"), "utf8")) as { folder?: string }
          if (!folder?.startsWith("file://")) return
          const { mtimeMs } = await fsp.stat(path.join(root, name, "state.vscdb"))
          const at = fileURLToPath(folder)
          if (now - mtimeMs < MAX_AGE_MS) projects.set(at, Math.max(mtimeMs, projects.get(at) ?? 0))
        } catch {
          /* not a local project, or half written */
        }
      }),
    )
  }
  return found ? projects : null
}
