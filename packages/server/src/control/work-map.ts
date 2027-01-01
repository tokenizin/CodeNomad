/** Puts tasks, sessions and branches on one map: how far each is, what is in its way, and where two change the same files. */
import path from "path"
import type { WorkFlag, WorkItem, WorkOverlap, WorkStage, WorkTool } from "./types.js"
import { recentStrokes } from "./strokes.js"
import type { GitFacts } from "./git-work.js"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Running, but silent for this long. */
export const SLOW_MS = 10 * MINUTE
/** Begun, and left alone for this long. */
export const STALE_MS = 48 * HOUR
/** Finished tasks of one size needed before they say how long one takes. */
const MIN_HISTORY = 3
const DAY = 24 * HOUR
/** Two sessions in one folder only get in each other's way when both are recent. */
const SAME_FOLDER_MS = 24 * HOUR
/** Finished work leaves the map after this. */
const DONE_MS = 7 * 24 * HOUR
export const MAX_ITEMS = 150
const MAX_OVERLAP_FILES = 5

/** One session of any tool. */
export interface ToolSession {
  id: string
  tool: WorkTool
  title: string
  folder: string
  branch?: string
  model?: string
  running: boolean
  needsYou?: boolean
  failed?: boolean
  /** Files it changed: absolute, or relative to `folder`. */
  edited: string[]
  /** When it used its tools. Missing when the tool does not say. */
  strokes?: number[]
  createdAt?: number
  updatedAt?: number
  conversationId?: string
  /** Text that may name the task it works on. */
  taskHint?: string
  /** What it was asked to do, in the person's words. */
  goal?: string
}

export interface TaskInput {
  taskId: string
  title?: string
  /** Canonical NomadWorks status. */
  status: string
  dependsOn?: unknown
  progress?: number
  complexity?: string
  hasEvidence?: boolean
  createdAt?: number
  /** Only when the task says so itself. */
  completedAt?: number
  updatedAt?: number
}

export interface WorkInputs {
  now: number
  sessions: ToolSession[]
  tasks: TaskInput[]
  /** Where the task files live. */
  tasksGit?: GitFacts
  tasksProject: string
  git: GitFacts[]
  /** The worktree each session's folder is in, by session id. */
  gitOf: ReadonlyMap<string, GitFacts>
}

const TASK_ID = /TASK-\d{4}-\d{2}-\d{2}-\d{3}/gi

/** Task ids in a `depends_on` value: a list, or free text such as "TASK-2026-12-05-003 (note), 004 (note)". */
export function parseDependsOn(value: unknown): string[] {
  if (Array.isArray(value)) return [...new Set(value.flatMap(parseDependsOn))]
  if (typeof value !== "string") return []
  const ids: string[] = []
  // Notes in brackets may hold numbers and commit ids of their own.
  for (const part of value.replace(/\([^)]*\)/g, " ").split(/[,;\s]+/)) {
    const full = part.match(TASK_ID)?.[0]
    if (full) ids.push(full.toUpperCase())
    else if (/^\d{3}$/.test(part) && ids.length > 0) ids.push(ids[ids.length - 1]!.slice(0, -3) + part)
  }
  return [...new Set(ids)]
}

const TASK_STAGE: Record<string, WorkStage> = {
  created: "idea",
  queued: "planned",
  in_progress: "building",
  blocked: "building",
  failed: "building",
  review: "review",
  completed: "done",
}

/** A session is as far as the files it changed: not begun, open, committed on a branch, or in the main branch. */
export function sessionStage(edited: readonly string[], git: GitFacts | undefined): WorkStage {
  if (edited.length === 0) return "idea"
  if (!git || edited.some((file) => git.dirty.has(file))) return "building"
  return edited.some((file) => git.ahead.has(file)) ? "review" : "done"
}

const isoOf = (ms: number | undefined) => (ms && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined)

interface Draft {
  item: WorkItem
  updated: number
  /** Where its open files are. */
  git?: GitFacts
  open: string[]
}

function relativeTo(root: string, folder: string, file: string): string | undefined {
  const relative = path.relative(root, path.resolve(folder, file))
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative.split(path.sep).join("/") : undefined
}

function findOverlaps(drafts: Draft[], now: number): WorkOverlap[] {
  const byFile = new Map<string, Draft[]>()
  for (const draft of drafts) {
    for (const file of draft.open) {
      const key = `${draft.git!.key}\0${file}`
      byFile.set(key, [...(byFile.get(key) ?? []), draft])
    }
  }
  const pairs = new Map<string, WorkOverlap>()
  for (const [key, sharing] of byFile) {
    for (let i = 0; i < sharing.length; i += 1) {
      for (const b of sharing.slice(i + 1)) {
        const a = sharing[i]!
        const sameFolder = a.git!.root === b.git!.root
        if (sameFolder && Math.min(a.updated, b.updated) < now - SAME_FOLDER_MS) continue
        const id = `${a.item.id}\0${b.item.id}`
        const pair = pairs.get(id) ?? { a: a.item.id, b: b.item.id, kind: sameFolder ? ("overwrite" as const) : ("merge" as const), files: [], count: 0 }
        pair.count += 1
        if (pair.files.length < MAX_OVERLAP_FILES) pair.files.push(key.slice(key.indexOf("\0") + 1))
        pairs.set(id, pair)
      }
    }
  }
  return [...pairs.values()].sort((a, b) => Number(b.kind === "overwrite") - Number(a.kind === "overwrite") || b.count - a.count)
}

/**
 * Changes made through the shell name no file. When one session alone is running in a folder, the open changes there
 * that no session claims are taken to be its own.
 */
function shellEdits(input: WorkInputs, editedOf: ReadonlyMap<ToolSession, string[]>): void {
  for (const git of input.git) {
    const here = input.sessions.filter((session) => input.gitOf.get(session.id) === git)
    const running = here.filter((session) => session.running)
    if (running.length !== 1) continue
    const claimed = new Set(here.flatMap((session) => editedOf.get(session)!))
    editedOf.get(running[0]!)!.push(...[...git.dirty].filter((file) => !claimed.has(file)))
  }
}

/** Middle duration in days of the finished tasks, by size. Nothing is guessed: sizes with little history are left out. */
export function typicalDays(tasks: readonly TaskInput[]): Map<string, number> {
  const bySize = new Map<string, number[]>()
  for (const { status, complexity, createdAt, completedAt } of tasks) {
    if (status !== "completed" || !complexity || !createdAt || !completedAt || completedAt <= createdAt) continue
    bySize.set(complexity, [...(bySize.get(complexity) ?? []), (completedAt - createdAt) / DAY])
  }
  return new Map(
    [...bySize].filter(([, days]) => days.length >= MIN_HISTORY).map(([size, days]) => {
      const sorted = days.sort((a, b) => a - b)
      const middle = sorted.length >> 1
      return [size, sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2]
    }),
  )
}

export function buildWorkMap(input: WorkInputs): { items: WorkItem[]; overlaps: WorkOverlap[]; hidden: number } {
  const { now } = input
  const drafts: Draft[] = []

  const taskItemId = new Map(input.tasks.map((task) => [task.taskId.match(TASK_ID)?.[0].toUpperCase() ?? task.taskId, `nomadworks:${task.taskId}`]))
  const taskFor = (hint: string | undefined) => {
    const named = hint?.match(TASK_ID)?.[0].toUpperCase()
    return named ? taskItemId.get(named) : undefined
  }

  const editedOf = new Map(
    input.sessions.map((session) => {
      const git = input.gitOf.get(session.id)
      return [session, git ? [...new Set(session.edited.flatMap((file) => relativeTo(git.root, session.folder, file) ?? []))] : [...session.edited]]
    }),
  )
  shellEdits(input, editedOf)

  const claimed = new Map<GitFacts, Set<string>>()
  for (const session of input.sessions) {
    const git = input.gitOf.get(session.id)
    const edited = editedOf.get(session)!
    const open = git ? edited.filter((file) => git.dirty.has(file) || git.ahead.has(file)) : []
    if (git) claimed.set(git, new Set([...(claimed.get(git) ?? []), ...open]))
    const branch = git?.branch ?? session.branch
    const taskId = taskFor(`${session.taskHint ?? ""} ${session.title} ${branch ?? ""}`)
    drafts.push({
      updated: session.updatedAt ?? 0,
      git,
      open,
      item: {
        id: session.id,
        tool: session.tool,
        title: session.title,
        project: git?.project ?? path.basename(session.folder),
        ...(branch ? { branch } : {}),
        // Work going on is not finished, whatever git says of the files so far.
        stage: session.running && edited.length > 0 ? "building" : sessionStage(edited, git),
        running: session.running,
        flags: [...(session.needsYou ? (["needsYou"] as const) : []), ...(session.failed ? (["failed"] as const) : [])],
        ...(session.model ? { model: session.model } : {}),
        dependsOn: [],
        waitingFor: [],
        ...(taskId ? { taskId } : {}),
        openFiles: open.length,
        ...(session.strokes ? { strokes: recentStrokes(session.strokes, now) } : {}),
        createdAt: isoOf(session.createdAt),
        updatedAt: isoOf(session.updatedAt),
        ...(session.conversationId ? { conversationId: session.conversationId } : {}),
      },
    })
  }

  // Open changes no known session made: a terminal, an editor, or an app that cannot be read.
  for (const git of input.git) {
    const open = [...new Set([...git.dirty, ...git.ahead])].filter((file) => !claimed.get(git)?.has(file))
    if (open.length === 0) continue
    const branch = git.branch ?? path.basename(git.root)
    const taskId = taskFor(branch)
    drafts.push({
      updated: 0,
      git,
      open,
      item: {
        id: `git:${git.root}`,
        tool: "git",
        title: branch,
        project: git.project,
        branch,
        stage: open.some((file) => git.dirty.has(file)) ? "building" : "review",
        running: false,
        flags: [],
        dependsOn: [],
        waitingFor: [],
        ...(taskId ? { taskId } : {}),
        openFiles: open.length,
      },
    })
  }

  const workers = new Map<string, Draft[]>()
  for (const draft of drafts) if (draft.item.taskId) workers.set(draft.item.taskId, [...(workers.get(draft.item.taskId) ?? []), draft])

  const typical = typicalDays(input.tasks)
  for (const task of input.tasks) {
    const stage = TASK_STAGE[task.status]
    if (!stage) continue
    const id = `nomadworks:${task.taskId}`
    const on = workers.get(id) ?? []
    const updated = Math.max(task.updatedAt ?? 0, task.createdAt ?? 0, ...on.map((worker) => worker.updated))
    const days = typical.get(task.complexity ?? "")
    const unmerged = stage === "done" && on.some((worker) => worker.item.openFiles > 0)
    // Older ones are history: the map is about what can still be acted on.
    const unproven = stage === "done" && !task.hasEvidence && Boolean(task.complexity) && task.complexity !== "tiny" && now - updated < DONE_MS
    const late = days !== undefined && stage !== "done" && stage !== "idea" && stage !== "planned" && now - (task.createdAt ?? now) > Math.max(DAY, 2 * days * DAY)
    const model = on.find((worker) => worker.item.running && worker.item.model)?.item.model
    const strokes = on.flatMap((worker) => (worker.item.strokes ? [worker.item.strokes] : []))
    drafts.push({
      updated,
      open: [],
      item: {
        id,
        tool: "nomadworks",
        title: task.title?.trim() || task.taskId,
        project: input.tasksGit?.project ?? input.tasksProject,
        stage,
        running: on.some((worker) => worker.item.running),
        flags: [
          ...(task.status === "blocked" || task.status === "failed" ? ([task.status] as const) : []),
          ...(late ? (["late"] as const) : []),
          ...(unmerged ? (["unmerged"] as const) : []),
          ...(unproven ? (["noEvidence"] as const) : []),
        ],
        ...(days === undefined ? {} : { typicalDays: Math.round(days * 10) / 10 }),
        ...(model ? { model } : {}),
        ...(task.progress === undefined ? {} : { progress: task.progress }),
        dependsOn: parseDependsOn(task.dependsOn).flatMap((dependency) => taskItemId.get(dependency) ?? []),
        waitingFor: [],
        openFiles: 0,
        // A task moves as those who work on it do.
        ...(strokes.length > 0 ? { strokes: recentStrokes(strokes.flat(), now) } : {}),
        createdAt: isoOf(task.createdAt),
        updatedAt: isoOf(updated),
        conversationId: id,
      },
    })
  }

  const byId = new Map(drafts.map((draft) => [draft.item.id, draft.item]))
  const overlaps = findOverlaps(drafts.filter((draft) => draft.git && draft.item.stage !== "done"), now)
  const overlapping = new Set(overlaps.flatMap((overlap) => [overlap.a, overlap.b]))

  for (const { item, updated } of drafts) {
    const flag = (name: WorkFlag, on: boolean) => on && !item.flags.includes(name) && item.flags.push(name)
    const age = updated ? now - updated : 0
    item.waitingFor = item.dependsOn.flatMap((id) => (byId.get(id) && byId.get(id)!.stage !== "done" ? [byId.get(id)!.title] : []))
    const begun = item.stage !== "idea" && item.stage !== "planned"
    flag("overlap", overlapping.has(item.id))
    flag("outOfOrder", begun && item.waitingFor.length > 0)
    flag("waitingOn", !begun && item.waitingFor.length > 0)
    flag("slow", item.running && !item.flags.includes("needsYou") && age > SLOW_MS)
    flag("stale", !item.running && !item.flags.includes("needsYou") && begun && item.stage !== "done" && age > STALE_MS)
  }

  // A chat that changed nothing and is not going on is not work in progress.
  const kept = drafts
    .filter(({ item, updated }) => (item.stage !== "done" || now - updated < DONE_MS || item.flags.length > 0) && (item.stage !== "idea" || item.tool === "nomadworks" || item.running || now - updated < SAME_FOLDER_MS))
    .sort((a, b) => rank(a.item) - rank(b.item) || b.updated - a.updated)
  const items = kept.slice(0, MAX_ITEMS).map(({ item }) => item)
  const listed = new Set(items.map((item) => item.id))
  return {
    items,
    overlaps: overlaps.filter((overlap) => listed.has(overlap.a) && listed.has(overlap.b)),
    hidden: kept.length - items.length,
  }
}

/** What to keep first when there is too much. */
function rank(item: WorkItem): number {
  if (item.flags.length > 0) return 0
  if (item.running) return 1
  return item.stage === "done" ? 3 : 2
}
