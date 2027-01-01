/** The evidence NomadWorks tasks leave: a folder per task, named by its number with or without the words after it. */
import { promises as fsp } from "fs"
import path from "path"

/** `TASK-2026-12-05-017` and `TASK-2026-12-05-017-fix` are the same task. */
export const sameTask = (a: string, b: string) => a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`)

export const listEvidence = async (root: string): Promise<string[]> => fsp.readdir(root).catch(() => [])

export async function readEvidence(root: string, taskId: string): Promise<string | undefined> {
  const folder = (await listEvidence(root)).find((name) => sameTask(name, taskId))
  if (!folder) return undefined
  const summary = await fsp.readFile(path.join(root, folder, "SUMMARY.md"), "utf8").catch(() => undefined)
  if (summary) return summary
  const files = await fsp.readdir(path.join(root, folder)).catch(() => [])
  return files.length > 0 ? `No summary. Files: ${files.slice(0, 20).join(", ")}` : undefined
}
