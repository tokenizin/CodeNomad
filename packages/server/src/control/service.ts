/** Reads every source and answers with the work map. Nothing is read while nobody asks. */
import fs from "fs"
import path from "path"
import type { CodeNomadCollectorDeps } from "../monitor/collectors/codenomad.js"
import type { OpenCodeCollectorDeps } from "../monitor/collectors/opencode.js"
import type { ChannelConversation } from "../monitor/types.js"
import type { ModelLoad } from "../model-throttle.js"
import { normalizeHost } from "../local-llm/service.js"
import type { TaskStatus } from "../server/routes/nomadworks-bridge-model.js"
import { ClaudeCodeSessions } from "./claude-code.js"
import { readCursorProjects } from "./cursor.js"
import { sameTask } from "./evidence.js"
import { EditedFiles, localSessions, openCodeSessions } from "./engine-sessions.js"
import { readGitWork, worktreeFinder, type GitFacts } from "./git-work.js"
import { buildModels, readOllama } from "./models.js"
import type { GoalCheck, WorkItem, WorkMapPayload, WorkSource } from "./types.js"
import { buildWorkMap, type TaskInput, type ToolSession } from "./work-map.js"

/** Pages asking at the same time share one look; so do quick repeats. */
const FRESH_MS = 4000

export interface ControlDeps {
  conversations: () => ChannelConversation[]
  opencode: OpenCodeCollectorDeps
  codenomad: CodeNomadCollectorDeps
  tasks: { list: () => Promise<TaskStatus[]>; root: string; evidence?: () => Promise<string[]>; file: (taskId: string) => string | null }
  modelLoad: () => ModelLoad[]
  /** What is known of a piece of work set against its goal. */
  goalOf?: (item: WorkItem) => GoalCheck | undefined
  claudeCode?: Pick<ClaudeCodeSessions, "read">
  cursor?: typeof readCursorProjects
  ollama?: () => ReturnType<typeof readOllama>
}

const ms = (value: unknown) => {
  const at = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN
  return Number.isFinite(at) ? at : undefined
}

export class ControlService {
  private readonly claudeCode: Pick<ClaudeCodeSessions, "read">
  private readonly edited = new EditedFiles()
  private sessions = new Map<string, ToolSession>()
  private look?: { at: number; map: Promise<WorkMapPayload> }

  constructor(private readonly deps: ControlDeps) {
    this.claudeCode = deps.claudeCode ?? new ClaudeCodeSessions()
  }

  read(now = Date.now()): Promise<WorkMapPayload> {
    if (this.look && now - this.look.at < FRESH_MS) return this.look.map
    const look = { at: now, map: this.build(now) }
    this.look = look
    look.map.catch(() => {
      if (this.look === look) this.look = undefined
    })
    return look.map
  }

  /** The next read looks again, for something just changed here. */
  invalidate(): void {
    this.look = undefined
  }

  /** What the last look found out about a session beyond the map. */
  session(id: string): ToolSession | undefined {
    return this.sessions.get(id)
  }

  private async build(now: number): Promise<WorkMapPayload> {
    const { deps } = this
    const rows = new Map(deps.conversations().map((row) => [row.id, row]))
    const [opencode, codenomad, claude, cursor, tasks, loaded, evidence] = await Promise.all([
      openCodeSessions(deps.opencode, this.edited, rows, now).catch(() => []),
      localSessions(deps.codenomad, this.edited, rows, now).catch(() => []),
      this.claudeCode.read(now).catch(() => null),
      (deps.cursor ?? readCursorProjects)().catch(() => null),
      deps.tasks.list().catch(() => []),
      (deps.ollama ?? (() => readOllama(normalizeHost())))(),
      (deps.tasks.evidence?.() ?? Promise.resolve([])).catch(() => []),
    ])
    this.edited.tidy()

    const sessions: ToolSession[] = [...opencode, ...codenomad, ...(claude ?? [])]
    this.sessions = new Map(sessions.map((session) => [session.id, session]))
    const folders = [deps.tasks.root, ...deps.opencode.listWorkspaces().map((workspace) => workspace.path), ...sessions.map((session) => session.folder), ...(cursor?.keys() ?? [])]
    const git = await readGitWork(folders)
    const find = await worktreeFinder(git)
    const gitOf = new Map<string, GitFacts>()
    await Promise.all(
      sessions.map(async (session) => {
        const facts = await find(session.folder)
        if (facts) gitOf.set(session.id, facts)
      }),
    )

    const built = buildWorkMap({ now, sessions, tasks: tasks.map((task) => this.task(task, evidence)), tasksGit: await find(deps.tasks.root), tasksProject: path.basename(deps.tasks.root), git, gitOf })
    for (const item of built.items) {
      item.goal = deps.goalOf?.(item)
      if (item.goal?.verdict === "drifting") item.flags.push("drift")
    }
    await this.nameCursor(built.items, cursor, find)
    return {
      updatedAt: now,
      ...built,
      models: buildModels(built.items, deps.modelLoad(), loaded ?? []),
      sources: this.sources(built.items, { claude: claude !== null, cursor: cursor?.size, ollama: loaded?.length }),
    }
  }

  private task(task: TaskStatus, evidence: readonly string[]): TaskInput {
    // Many task files give only the day they were made. When the file last changed says more.
    const file = this.deps.tasks.file(task.taskId)
    const changed = file ? fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs : undefined
    return {
      taskId: task.taskId,
      title: task.title,
      status: task.status,
      dependsOn: task.depends_on ?? task.dependsOn,
      progress: task.progressPct,
      complexity: task.complexity,
      hasEvidence: Boolean(task.hasEvidence) || evidence.some((name) => sameTask(name, task.taskId)),
      completedAt: ms(task.completedAt),
      createdAt: ms(task.createdAt) ?? ms(task.created),
      updatedAt: ms(task.updatedAt) ?? changed,
    }
  }

  /** Changes no session made, in a folder Cursor has open, are most likely Cursor's or the person's in it. */
  private async nameCursor(items: WorkItem[], cursor: Map<string, number> | null, find: (folder: string) => Promise<GitFacts | undefined>) {
    for (const [folder, at] of cursor ?? []) {
      const facts = await find(folder)
      const item = facts && items.find((entry) => entry.id === `git:${facts.root}`)
      if (!item) continue
      item.tool = "cursor"
      item.updatedAt = new Date(at).toISOString()
    }
  }

  private sources(items: readonly WorkItem[], seen: { claude: boolean; cursor?: number; ollama?: number }): WorkSource[] {
    const count = (tool: WorkItem["tool"]) => items.filter((item) => item.tool === tool).length
    return [
      { tool: "nomadworks", state: "connected", items: count("nomadworks") },
      { tool: "codenomad", state: "connected", items: count("codenomad") },
      { tool: "opencode", state: "connected", items: count("opencode") },
      { tool: "git", state: "connected", items: count("git") },
      { tool: "claude-code", state: seen.claude ? "connected" : "not_found", items: count("claude-code") },
      { tool: "cursor", state: seen.cursor === undefined ? "not_found" : "partial", items: count("cursor") },
      { tool: "ollama", state: seen.ollama === undefined ? "not_found" : "connected", items: seen.ollama ?? 0 },
      { tool: "hermes", state: "unsupported", items: 0 },
      { tool: "perplexity", state: "unsupported", items: 0 },
    ]
  }
}
