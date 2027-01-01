/**
 * Claude Code's own record of its sessions: one JSONL file each under `~/.claude/projects`. Only what places a session
 * on the map is kept: folder, branch, model, times and the paths it edited. Messages are read past, not kept.
 */
import { promises as fsp } from "fs"
import os from "os"
import path from "path"
import readline from "readline"
import { createReadStream } from "fs"
import { recentStrokes } from "./strokes.js"
import type { ToolSession } from "./work-map.js"

const MAX_AGE_MS = 7 * 24 * 3_600_000
const MAX_SESSIONS = 40
/** A session has no "running" mark. One that wrote this recently is taken to be running. */
const RUNNING_MS = 90_000
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"])

interface Known {
  offset: number
  title?: string
  prompt?: string
  cwd?: string
  branch?: string
  model?: string
  startedAt?: number
  updatedAt?: number
  edited: Set<string>
  /** When it used a tool. A set: the last line may be read twice. */
  strokes: Set<number>
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined)

/** Takes one line into account. Lines come in many kinds and change between versions: what is not understood is skipped. */
export function readLine(known: Known, line: string): void {
  let row: Record<string, any>
  try {
    row = JSON.parse(line)
  } catch {
    return
  }
  if (!row || typeof row !== "object") return
  if (row.type === "custom-title") known.title = text(row.customTitle) ?? known.title
  else if (row.type === "ai-title") known.title ??= text(row.aiTitle)
  if (row.type !== "user" && row.type !== "assistant") return
  const at = Date.parse(row.timestamp)
  if (Number.isFinite(at)) {
    known.startedAt ??= at
    known.updatedAt = at
  }
  known.cwd = text(row.cwd) ?? known.cwd
  known.branch = text(row.gitBranch) ?? known.branch
  const content = row.message?.content
  if (row.type === "user") {
    const said = typeof content === "string" ? content : Array.isArray(content) ? content.find((part) => part?.type === "text")?.text : undefined
    // Text in angle brackets is put there by the tool, not the person.
    if (!known.prompt && !row.isMeta && !row.isSidechain && text(said) && !said.trimStart().startsWith("<")) known.prompt = said.trim().slice(0, 1500)
    return
  }
  const model = text(row.message?.model)
  if (model && !model.startsWith("<")) known.model = model
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type === "tool_use" && Number.isFinite(at)) known.strokes.add(at)
    const file = part?.type === "tool_use" && EDITS.has(part.name) ? text(part.input?.file_path ?? part.input?.notebook_path) : undefined
    if (file) known.edited.add(file)
  }
}

export class ClaudeCodeSessions {
  private readonly known = new Map<string, Known>()

  constructor(private readonly root = path.join(process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), ".claude"), "projects")) {}

  /** Null when Claude Code is not on this machine. */
  async read(now = Date.now()): Promise<ToolSession[] | null> {
    const folders = await fsp.readdir(this.root, { withFileTypes: true }).catch(() => null)
    if (!folders) return null
    const files = (
      await Promise.all(
        folders.filter((entry) => entry.isDirectory()).map(async (entry) => {
          const folder = path.join(this.root, entry.name)
          const names = (await fsp.readdir(folder).catch(() => [])).filter((name) => name.endsWith(".jsonl"))
          return Promise.all(names.map(async (name) => ({ file: path.join(folder, name), stat: await fsp.stat(path.join(folder, name)).catch(() => null) })))
        }),
      )
    )
      .flat()
      .filter((entry) => entry.stat && now - entry.stat.mtimeMs < MAX_AGE_MS)
      .sort((a, b) => b.stat!.mtimeMs - a.stat!.mtimeMs)
      .slice(0, MAX_SESSIONS)

    const listed = new Set(files.map(({ file }) => file))
    for (const file of this.known.keys()) if (!listed.has(file)) this.known.delete(file)

    const sessions: ToolSession[] = []
    // One at a time: a first look at long transcripts should not take over the disk.
    for (const { file, stat } of files) {
      const known = await this.follow(file, stat!.size).catch(() => null)
      if (!known?.cwd) continue
      const id = path.basename(file, ".jsonl")
      known.strokes = new Set(recentStrokes(known.strokes, now))
      sessions.push({
        id: `claude-code:${id}`,
        tool: "claude-code",
        title: known.title ?? known.prompt?.split("\n")[0]!.slice(0, 120) ?? id,
        folder: known.cwd,
        branch: known.branch,
        model: known.model,
        running: now - stat!.mtimeMs < RUNNING_MS,
        edited: [...known.edited],
        strokes: [...known.strokes],
        goal: known.prompt,
        createdAt: known.startedAt,
        updatedAt: known.updatedAt,
      })
    }
    return sessions
  }

  /** Transcripts only grow, so each look reads what was added since the last one, up to the last whole line. */
  private async follow(file: string, size: number): Promise<Known> {
    let known = this.known.get(file)
    if (!known || size < known.offset) known = { offset: 0, edited: new Set(), strokes: new Set() }
    this.known.set(file, known)
    if (size <= known.offset) return known
    const lines = readline.createInterface({ input: createReadStream(file, { start: known.offset, end: size - 1 }), crlfDelay: Infinity })
    let last: string | undefined
    for await (const line of lines) {
      if (last !== undefined) {
        readLine(known, last)
        known.offset += Buffer.byteLength(last) + 1
      }
      last = line
    }
    // The last line may still be being written. If it is whole it is read now; reading it again later changes nothing.
    if (last) readLine(known, last)
    return known
  }
}
