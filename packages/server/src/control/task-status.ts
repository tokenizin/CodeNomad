/** Changes the state of a NomadWorks task: its `status:` line, the folder that state lives in, and a note of who agreed. */
import fs from "fs"
import path from "path"
import type { ProposedStatus } from "./types.js"

export interface TaskFolders {
  todo: string
  blocked: string
  done: string
}

const FOLDER: Record<ProposedStatus, keyof TaskFolders> = {
  queued: "todo",
  in_progress: "todo",
  review: "todo",
  blocked: "blocked",
  completed: "done",
  cancelled: "done",
}

/** Changes only the lines it is about, so the rest of the file stays as its author wrote it. */
export function withStatus(content: string, status: ProposedStatus, from: string, reason: string, now = new Date()): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)
  if (!match) throw new Error("The task file has no header")
  const at = now.toISOString()
  const set = (header: string, key: string, value: string) => {
    const line = new RegExp(`^${key}:.*$`, "m")
    return line.test(header) ? header.replace(line, () => `${key}: ${value}`) : `${header}\n${key}: ${value}`
  }
  let header = set(set(match[1]!, "status", status), "updatedAt", at)
  if (status === "completed") header = set(header, "completedAt", at)
  else header = header.replace(/^completedAt:.*\r?\n?/m, "").trimEnd()
  const why = reason.replace(/\s+/g, " ").trim()
  const note = `- ${at}: ${from} → ${status}, approved in Mistro Control${why ? `. ${why}` : ""}`
  const body = content.slice(match[0].length).trimEnd()
  const heading = "## Status changes"
  // The list is the last thing in the file, or it is begun anew.
  const listed = new RegExp(`\\n${heading}\\n(?:\\n|- .*(?:\\n|$))*$`).test(`${body}\n`)
  return `---\n${header}\n---${body}${listed ? "\n" : `\n\n${heading}\n\n`}${note}\n`
}

export function changeTaskStatus(file: string, folders: TaskFolders, status: ProposedStatus, from: string, reason: string): void {
  const target = path.join(folders[FOLDER[status]], path.basename(file))
  if (target !== file && fs.existsSync(target)) throw new Error("Another task file has that name there")
  const next = withStatus(fs.readFileSync(file, "utf8"), status, from, reason)
  // Beside the target first, so a crash leaves the old file or the new one, never half of one.
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.mistro.tmp`
  fs.writeFileSync(temporary, next)
  fs.renameSync(temporary, target)
  if (target !== file) fs.rmSync(file)
}
