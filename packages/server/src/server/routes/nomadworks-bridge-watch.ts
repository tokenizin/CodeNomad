import { EVIDENCES_ROOT, TASK_LANES, activeWatchers, isTerminalStatus, lastProgressMap, processedClickflowPrompts, progressBus, resolveTaskFile } from "./nomadworks-bridge-model"
import type { CanonicalTaskStatus, TaskLane, TaskStatus } from "./nomadworks-bridge-model"
import YAML from "yaml"
import { collectEvidence, createTaskFile, parseTaskFile } from "./nomadworks-bridge-tasks"
import { detectAndProcessClickflow } from "./nomadworks-bridge-clickflow"
import fs from "fs"
import path from "path"
import { streamCausalUpdate } from "./nomadworks-bridge-progress"

/**
 * Invoke a PMA delegate node through the NomadWorks bridge.
 * Creates a task file with execution context in frontmatter, watches for
 * completion, and links evidence back to the execution node.
 */
export async function invokePmaNode(params: {
  intent: string
  agentType: string
  executionNodeId: string
  executionId: string
  context?: Record<string, unknown>
  send: (msg: string) => void
}): Promise<{ taskId: string; evidence?: any }> {
  const { intent, agentType, executionNodeId, executionId, context = {}, send } = params

  // Create task file with execution context in frontmatter
  const { taskId, taskFilePath } = await createTaskFile({
    intent,
    agentType,
    sessionId: executionId, // Use executionId as sessionId for tracking
    complexity: 'standard',
    context,
    cacheKeyOverride: `${executionId}::${executionNodeId}`,
    extraFrontmatter: { executionNodeId, executionId },
  })

  // Watch for completion — return a promise
  return new Promise((resolve, reject) => {
    const unwatch = watchTask(taskId, send, (status: TaskStatus) => {
      if (status.status === 'completed') {
        unwatch()
        // Collect evidence and link to execution node
        collectEvidence(taskId, executionId, send).catch(() => {})
        resolve({ taskId, evidence: status })
      } else if (status.status === 'failed' || status.status === 'cancelled') {
        // 'cancelled' previously fell through and left this promise pending
        // forever — a cancelled node would hang its whole DAG execution.
        unwatch()
        const errorMessage =
          typeof status.errorMessage === "string" && status.errorMessage.trim().length > 0
            ? status.errorMessage
            : status.status === 'cancelled'
              ? "Task cancelled"
              : "Task failed"
        reject(new Error(errorMessage))
      }
    })
  })
}

/**
 * Watch a task file for status changes and stream updates via WS.
 *
 * Uses a dual-path strategy:
 *   PRIMARY: In-memory ProgressEventBus — updateTaskProgress() emits directly,
 *            subscribers receive the event in the same tick (no polling delay).
 *   FALLBACK: fs.watch — detects changes from external editors, git operations,
 *             or agent writes that bypass updateTaskProgress().
 *
 * De-duplication: the bus records the content it just wrote, and fs.watch
 * skips any change whose content matches. A plain boolean cannot do this —
 * two rapid bus emits leave the flag set for only one of the two fs.watch
 * callbacks, so the second was delivered twice.
 *
 * Returns an unsubscribe function for cleanup.
 *
 * @param taskId - The task to watch
 * @param send - WS send callback
 * @param onStatus - Optional callback invoked on every status change (including terminal)
 * @param signal - Optional AbortSignal for external cancellation
 */
export function watchTask(
  taskId: string,
  send: (msg: string) => void,
  onStatus?: (status: TaskStatus) => void,
  signal?: AbortSignal,
): () => void {
  // If already watching, return existing unsubscribe
  const existing = activeWatchers.get(taskId)
  if (existing) return existing

  // Pre-aborted signal — return a no-op unsubscribe immediately
  if (signal?.aborted) {
    return () => { /* no-op */ }
  }

  const resolved = resolveTaskFile(taskId)
  if (!resolved) {
    console.warn(`[nomadworks-bridge] Cannot watch ${taskId}: file not found in any lane`)
    return () => { /* no-op */ }
  }
  const filePath = resolved.filePath
  let currentLane: TaskLane = resolved.lane

  let lastContent = fs.readFileSync(filePath, "utf-8")
  /** Content hashes already delivered via the bus — fs.watch skips these. */
  const emittedContent = new Set<string>()

  const rememberEmitted = () => {
    try {
      const now = fs.readFileSync(filePath, "utf-8")
      emittedContent.add(now)
      // Bound the set — only the most recent writes can race with fs.watch.
      if (emittedContent.size > 8) {
        emittedContent.delete(emittedContent.values().next().value as string)
      }
    } catch { /* file may have moved lanes */ }
  }

  // ══════════════════════════════════════════════════════════════
  // PRIMARY PATH: subscribe to in-memory event bus
  // ══════════════════════════════════════════════════════════════
  const busUnsub = progressBus.subscribe(taskId, (event) => {
    rememberEmitted()
    send(event.rawPayload)

    if (event.stage === "complete") {
      const sid = extractSessionIdFromFile(taskId)
      collectEvidence(taskId, sid, send).catch(() => {})
      streamCausalUpdate(taskId, sid, send).catch(() => {})
    }

    if (
      event.type === "nomadworks_task_status" &&
      event.status &&
      isTerminalStatus(event.status as CanonicalTaskStatus)
    ) {
      const sid = extractSessionIdFromFile(taskId)
      collectEvidence(taskId, sid, send).catch(() => {})
      streamCausalUpdate(taskId, sid, send).catch(() => {})
      // Invoke onStatus BEFORE unsubscribe so callers can clean up their own state
      if (onStatus) {
        const status = readTaskStatusSync(taskId)
        if (status) onStatus(status)
      }
      unsubscribe()
    }
  })

  // ══════════════════════════════════════════════════════════════
  // FALLBACK PATH: fs.watch for external edits
  // ══════════════════════════════════════════════════════════════
  const watcher = fs.watch(filePath, (eventType) => {
    try {
      let content: string
      if (fs.existsSync(filePath)) {
        content = fs.readFileSync(filePath, "utf-8")
      } else {
        // The file is gone from this lane. That is almost always a lane MOVE
        // (todo → blocked / done), which is a state transition, not a deletion —
        // reporting "removed" here dropped every completion that closed by
        // moving the file. Re-resolve before concluding anything.
        const moved = resolveTaskFile(taskId)
        if (!moved) {
          send(JSON.stringify({
            type: "nomadworks_task_status",
            taskId,
            status: "cancelled",
            terminal: true,
            reason: "task file removed from all lanes",
          }))
          unsubscribe()
          return
        }
        currentLane = moved.lane
        content = fs.readFileSync(moved.filePath, "utf-8")
        const movedStatus = parseTaskFile(content, taskId, currentLane)
        if (movedStatus) {
          send(JSON.stringify({ type: "nomadworks_task_status", ...movedStatus, laneChanged: true }))
          if (onStatus) onStatus(movedStatus)
          if (movedStatus.terminal) {
            collectEvidence(taskId, (movedStatus.sessionId as string) || "", send).catch(() => {})
            streamCausalUpdate(taskId, (movedStatus.sessionId as string) || "", send).catch(() => {})
            unsubscribe()
          }
        }
        return
      }

      if (eventType !== "change") return
      // Already delivered through the event bus — skip the fs.watch round-trip.
      if (emittedContent.has(content)) return
      if (content === lastContent) return
      lastContent = content

      const status = parseTaskFile(content, taskId, currentLane)
      if (!status) return

      send(JSON.stringify({ type: "nomadworks_task_status", ...status }))
      if (onStatus) onStatus(status)

      // ── Agent Progress Detection (fs.watch fallback) ────
      const currentStage = status.progressStage
      const currentMessage = status.progressMessage
      const lastKnown = lastProgressMap.get(taskId)

      if (currentStage && (currentStage !== lastKnown?.stage || currentMessage !== lastKnown?.message)) {
        lastProgressMap.set(taskId, { stage: currentStage, message: currentMessage })

        const stepId = `${taskId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const rawSessionId = (status.sessionId as string) || ""
        const rawAgentType = (status as any).agentType as string | undefined
        const agentType = rawSessionId.startsWith("ses_") ? rawAgentType || "developer" : "developer"

        send(JSON.stringify({
          type: "agent_progress", taskId, agentType,
          sessionId: status.sessionId || "", stepId,
          stage: currentStage, content: currentMessage || "",
          pct: status.progressPct, timestamp: new Date().toISOString(),
        }))

        if (currentStage === "complete") {
          collectEvidence(taskId, status.sessionId as string || "", send).catch(() => {})
          streamCausalUpdate(taskId, status.sessionId as string || "", send).catch(() => {})
        }
      }
      // ── End Agent Progress Detection ─────────────────────

      // ── ClickFlow Prompt Detection ─────────────────────────────
      // Check if the task file has a clickflow_prompt field that hasn't
      // been processed yet. This allows agents to ask interactive questions
      // by writing to the task file frontmatter.
      if (status.clickflow_prompt && !status.clickflow_result) {
        // Re-parse the full frontmatter object
        const fmMatch = content.match(/^---\n([\s\S]*?)\n---/)
        if (fmMatch) {
          try {
            const fullFm = YAML.parse(fmMatch[1])
            if (fullFm && typeof fullFm === 'object' && fullFm.clickflow_prompt) {
              // Process asynchronously — don't block the fs.watch handler
              detectAndProcessClickflow(taskId, fullFm, send).catch((err) => {
                console.error(`[nomadworks-bridge] ClickFlow detection error for ${taskId}:`, err)
              })
            }
          } catch {
            // Ignore parse errors
          }
        }
      }
      // ── End ClickFlow Prompt Detection ──────────────────────

      if (status.terminal) {
        const sid = (status.sessionId as string) || (status.sourceStepId as string) || ""
        collectEvidence(taskId, sid, send).catch(() => {})
        streamCausalUpdate(taskId, sid, send).catch(() => {})
        unsubscribe()
      }
    } catch {
      // Ignore transient errors during rapid writes
    }
  })

  const unsubscribe = () => {
    try { watcher.close() } catch { /* already closed */ }
    busUnsub()
    activeWatchers.delete(taskId)
    progressBus.unsubscribeAll(taskId)
    lastProgressMap.delete(taskId)
    processedClickflowPrompts.delete(taskId)
  }

  // ══════════════════════════════════════════════════════════════
  // AbortSignal listener — external cancellation
  // ══════════════════════════════════════════════════════════════
  // Defined AFTER unsubscribe so the closure captures the initialized const.
  if (signal) {
    signal.addEventListener("abort", () => unsubscribe(), { once: true })
  }

  activeWatchers.set(taskId, unsubscribe)
  return unsubscribe
}

/** Read a taskId's sessionId from disk (best-effort, for evidence collection). */
function extractSessionIdFromFile(taskId: string): string {
  try {
    const resolved = resolveTaskFile(taskId)
    if (!resolved) return ""
    const content = fs.readFileSync(resolved.filePath, "utf-8")
    const fm = content.match(/^---\n([\s\S]*?)\n---/)
    if (!fm) return ""
    const parsed = YAML.parse(fm[1])
    return (parsed?.sessionId as string) || (parsed?.sourceStepId as string) || ""
  } catch {
    return ""
  }
}

/**
 * Synchronous status read for use in terminal callbacks (avoids await in unsubscribe path).
 */
function readTaskStatusSync(taskId: string): TaskStatus | null {
  const resolved = resolveTaskFile(taskId)
  if (!resolved) return null
  try {
    const content = fs.readFileSync(resolved.filePath, "utf-8")
    return parseTaskFile(content, taskId, resolved.lane)
  } catch {
    return null
  }
}

/**
 * List all NomadWorks task files from disk.
 * Scans tasks/todo/ and tasks/done/ directories for .md files with
 * YAML frontmatter, and checks whether evidence exists for each task.
 */
export async function listTasks(sessionId?: string): Promise<TaskStatus[]> {
  const results: TaskStatus[] = []
  const seen = new Set<string>()

  // All three lanes — omitting `blocked` made blocked work invisible to every
  // caller that lists tasks, including the concierge's own status reporting.
  for (const { lane, dir } of TASK_LANES) {
    if (!fs.existsSync(dir)) continue

    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue

      const filePath = path.join(dir, entry.name)
      try {
        const content = fs.readFileSync(filePath, "utf-8")
        const status = parseTaskFile(content, entry.name.replace(".md", ""), lane)

        if (status && status.taskId && !seen.has(status.taskId)) {
          // When sessionId is provided, only include tasks whose frontmatter sessionId matches
          if (sessionId && status.sessionId !== sessionId) continue

          seen.add(status.taskId)

          // Check for evidence directory
          const evidenceDir = path.join(EVIDENCES_ROOT, status.taskId)
          const hasEvidence = fs.existsSync(path.join(evidenceDir, "SUMMARY.md"))
          if (hasEvidence) {
            status.hasEvidence = true
            try {
              status.evidenceSummary = fs.readFileSync(
                path.join(evidenceDir, "SUMMARY.md"),
                "utf-8",
              )
            } catch {
              // ignore read errors on evidence
            }
          }

          results.push(status)
        }
      } catch {
        // Skip unparseable files
      }
    }
  }

  // Sort newest-first by updatedAt, then createdAt
  return results.sort((a, b) => {
    const aTime = a.updatedAt || a.createdAt || ""
    const bTime = b.updatedAt || b.createdAt || ""
    return bTime.localeCompare(aTime)
  })
}

// ── Default Bridge Instance ───────────────────────────────────
