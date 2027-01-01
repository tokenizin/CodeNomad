/** Puts Mistro Control together. */
import { promises as fsp } from "fs"
import type { ChannelConversation, ChannelMessage } from "../monitor/types.js"
import { Mistro } from "./assistant.js"
import { think, type Brain } from "./brain.js"
import { GoalChecks, type WorkDetails } from "./goal.js"
import { Proposals } from "./proposals.js"
import { ControlService, type ControlDeps } from "./service.js"
import { changeTaskStatus, type TaskFolders } from "./task-status.js"
import { ControlWatch } from "./watch.js"

export interface ControlOptions extends Omit<ControlDeps, "goalOf"> {
  folders: TaskFolders
  evidenceOf: (taskId: string) => Promise<string | undefined>
  loadThread: (conversation: ChannelConversation) => Promise<ChannelMessage[]>
  /** Something Mistro said or asked for is new. */
  onChange: () => void
  onError?: (error: unknown) => void
  /** Set work against its goal unasked. Off by default: it keeps a model busy. */
  checkGoals?: boolean
  think?: Brain
}

export function createControl(options: ControlOptions) {
  const brain = options.think ?? think
  const goals: GoalChecks = new GoalChecks(brain, (id) => details(id))
  const service = new ControlService({ ...options, goalOf: (item) => goals.of(item) })

  async function details(id: string): Promise<WorkDetails | null> {
    const item = (await service.read()).items.find((entry) => entry.id === id)
    if (!item) return null
    if (item.tool === "nomadworks") {
      const taskId = id.slice("nomadworks:".length)
      const file = options.tasks.file(taskId)
      const workers = (await service.read()).items.filter((entry) => entry.taskId === id)
      return {
        item,
        goal: file ? await fsp.readFile(file, "utf8").catch(() => undefined) : undefined,
        files: [...new Set(workers.flatMap((worker) => service.session(worker.id)?.edited ?? []))],
        evidence: await options.evidenceOf(taskId),
      }
    }
    const session = service.session(id)
    const row = options.conversations().find((entry) => entry.id === item.conversationId)
    const thread = row ? await options.loadThread(row).catch(() => []) : []
    return {
      item,
      goal: session?.goal ?? thread.find((message) => message.role === "user")?.content,
      files: session?.edited ?? [],
      latest: [...thread].reverse().find((message) => message.role === "assistant" && message.content.trim())?.content,
    }
  }

  const statusOf = async (taskId: string) => (await options.tasks.list()).find((task) => task.taskId === taskId)?.status ?? null
  const proposals = new Proposals({
    statusOf,
    apply(taskId, to, from, reason) {
      const file = options.tasks.file(taskId)
      if (!file) throw new Error("The task has no file")
      changeTaskStatus(file, options.folders, to, from, reason)
      service.invalidate()
    },
  })
  const read = () => service.read()
  const mistro = new Mistro({ think: brain, proposals, onChange: options.onChange, tools: { read, details, goals, proposals, statusOf } })
  const watch = new ControlWatch({
    read,
    onError: options.onError,
    async after({ items }) {
      if (!options.checkGoals) return
      // One each look, and only where a judgement can still change something.
      const next = items.find((item) => !item.goal && !tried.has(`${item.id}|${item.updatedAt}`) && (item.stage === "review" || (item.stage === "done" && item.tool === "nomadworks")))
      if (!next) return
      tried.add(`${next.id}|${next.updatedAt}`)
      await goals.check(next.id)
      service.invalidate()
    },
  })
  const tried = new Set<string>()

  return {
    read,
    mistro,
    watch,
    async checkGoal(id: string, locale?: string) {
      const check = await goals.check(id, locale)
      service.invalidate()
      return check
    },
  }
}
export type Control = ReturnType<typeof createControl>
