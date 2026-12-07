/**
 * PMA Proxy Module — NomadWorks Bridge for TokiDAPP
 *
 * Translates TokiDAPP WebSocket orchestration requests into NomadWorks
 * task files on disk, and streams execution status back to the frontend.
 *
 * Architecture:
 *   TokiDAPP UI ──WS──→ CodeNomad Server (:9940)
 *                          ├── 1. nomadworks_invoke handler
 *                          │      └── Creates tasks/todo/TASK-{slug}.md
 *                          │      └── Updates tasks/current.md
 *                          │      └── Returns task ID + status
 *                          ├── 2. nomadworks_status handler
 *                          │      └── Reads task file for latest status
 *                          ├── 3. watchTask — in-memory event bus + fs.watch fallback
 *                          │      └── Updates from updateTaskProgress arrive via event bus
 *                          │      └── fs.watch detects external edits (editor, agent file writes)
 *                          │      └── Sends nomadworks_task_status + agent_progress updates
 *                          └── 4. updateTaskProgress — write progress to frontmatter + emit
 *                                 └── PMA agent writes progress_stage, progress_message
 *                                 └── Emits directly to event bus → WS subscribers (no polling)
 *                                 └── fs.watch detects disk change as fallback
 *
 * Event Bus Architecture:
 *   updateTaskProgress() writes to disk (persistence) AND emits to in-memory
 *   ProgressEventBus. The watchTask() handler subscribes to the event bus for
 *   immediate delivery while keeping fs.watch as a fallback for external file
 *   changes (editor, git checkout, agent-side write from another process).
 */
import { BLOCKED_DIR, DONE_DIR, TODO_DIR, activeWatchers, lastProgressMap, processedClickflowPrompts, progressBus } from "./nomadworks-bridge-model"
import type { NomadworksBridge } from "./nomadworks-bridge-model"
import { createTaskFile, readTaskStatus } from "./nomadworks-bridge-tasks"
import { listTasks, watchTask } from "./nomadworks-bridge-watch"
import { updateTaskProgress } from "./nomadworks-bridge-progress"

export { ProgressEventBus, isTerminalStatus, normalizeStatus, resolveTaskFile } from "./nomadworks-bridge-model"
export type { AgentProgressStage, CanonicalTaskStatus, CreateTaskParams, CreateTaskResult, NomadworksBridge, ProgressEvent, TaskLane, TaskStatus } from "./nomadworks-bridge-model"
export { invokePmaNode } from "./nomadworks-bridge-watch"

// ── Constants ─────────────────────────────────────────────────

export const bridge: NomadworksBridge = {
  createTaskFile,
  readTaskStatus,
  watchTask,
  listTasks,
  updateTaskProgress,
  eventBus: progressBus,
}

/** Directories the bridge treats as task lanes (exported for diagnostics/tests). */
export const TASK_LANE_DIRS = { todo: TODO_DIR, blocked: BLOCKED_DIR, done: DONE_DIR }

// ── Diagnostic Helpers ─────────────────────────────────────────
// Exported for tests and runtime diagnostics.

/** Returns the number of currently active watchers. */
export function getActiveWatcherCount(): number {
  return activeWatchers.size
}

/** Returns the total number of processed clickflow prompts across all tasks. */
export function getProcessedPromptCount(): number {
  let count = 0
  for (const set of processedClickflowPrompts.values()) {
    count += set.size
  }
  return count
}

/** Returns the number of entries in the last progress map. */
export function getLastProgressCount(): number {
  return lastProgressMap.size
}
