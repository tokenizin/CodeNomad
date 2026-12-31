/** Mistro Control's map of the work going on: every task, session and branch in one shape, whatever tool it is done with. */

export type WorkTool = "nomadworks" | "codenomad" | "opencode" | "claude-code" | "cursor" | "git"

/** How far the work has come. Read from evidence (task status, edited files, git), never from what an agent says of itself. */
export type WorkStage = "idea" | "planned" | "building" | "review" | "done"

export type WorkFlag =
  /** A permission or question waits for a person. */
  | "needsYou"
  | "blocked"
  | "failed"
  /** Same files changed elsewhere: see `overlaps`. */
  | "overlap"
  /** Started or finished before something it depends on was done. */
  | "outOfOrder"
  /** Not started, and something it depends on is not done. */
  | "waitingOn"
  /** Running without a sign of life for a while. */
  | "slow"
  /** Begun, not finished, and nobody is on it. */
  | "stale"

export interface WorkItem {
  id: string
  tool: WorkTool
  title: string
  /** Name of the project: the repository, shared by its worktrees and clones. */
  project: string
  branch?: string
  stage: WorkStage
  running: boolean
  flags: WorkFlag[]
  model?: string
  /** 0 to 100, when the source reports it. */
  progress?: number
  /** Ids of the items it depends on, when they are listed. */
  dependsOn: string[]
  /** What it depends on that is not done, by name. */
  waitingFor: string[]
  /** The task this session works on. */
  taskId?: string
  /** How many files it changed that are not in the main branch yet. */
  openFiles: number
  createdAt?: string
  updatedAt?: string
  /** The channel monitor's row for it, when there is one. */
  conversationId?: string
}

export interface WorkOverlap {
  a: string
  b: string
  /** `overwrite`: same folder, so one can undo the other now. `merge`: different branches, so it shows at the merge. */
  kind: "overwrite" | "merge"
  /** The first few files. */
  files: string[]
  count: number
}

export interface WorkModel {
  model: string
  running: number
  total: number
  /** Requests held back by the rate limiter right now. */
  queued?: number
  /** Times the provider refused for being over its limit. */
  rateLimited?: number
  /** In Ollama's memory now, in bytes. */
  loadedBytes?: number
}

export interface WorkSource {
  tool: WorkTool | "ollama" | "hermes" | "perplexity"
  /** `partial`: only which projects it works in. `unsupported`: no way to read it is known. */
  state: "connected" | "partial" | "not_found" | "unsupported"
  items: number
}

export interface WorkMapPayload {
  updatedAt: number
  items: WorkItem[]
  overlaps: WorkOverlap[]
  models: WorkModel[]
  sources: WorkSource[]
  /** Items left out because there were too many. */
  hidden: number
}
