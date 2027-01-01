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
  /** Taking more than twice as long as finished tasks of its size did. */
  | "late"
  /** Marked done while files of it are not in the main branch. */
  | "unmerged"
  /** Marked done without the evidence that its size of task asks for. */
  | "noEvidence"
  /** Checked against its goal, and going somewhere else. See `goal`. */
  | "drift"

/** What the model made of the work, set against what was asked for. */
export interface GoalCheck {
  verdict: "onTrack" | "drifting" | "unclear"
  reason: string
  /** Asked for, and not found in the work. */
  missing: string[]
  at: string
}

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
  /** When it used its tools in the last minute, by the server's clock. Missing when its source does not say: then nobody may pretend to know. */
  strokes?: number[]
  /** Days that finished tasks of this size took, in the middle. Only when enough of them say. */
  typicalDays?: number
  goal?: GoalCheck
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

/** Task states Mistro may propose. */
export type ProposedStatus = "queued" | "in_progress" | "blocked" | "review" | "completed" | "cancelled"

export interface StatusProposal {
  id: string
  changes: Array<{ taskId: string; title: string; from: string; to: ProposedStatus }>
  reason: string
  at: string
}

export interface ProposalResult {
  /** Why a change was not made, by task title. Empty when all were. */
  failed: Array<{ title: string; reason: "changed" | "missing" | "error" }>
}

export interface MistroTurn {
  id: string
  role: "owner" | "mistro"
  text: string
  at: string
}

export interface MistroState {
  turns: MistroTurn[]
  proposals: StatusProposal[]
  /** An answer is being worked out. */
  busy: boolean
}
