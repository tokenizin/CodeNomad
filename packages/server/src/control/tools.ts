/** What Mistro can do: look at the work, set it against its goal, and ask for a task's state to be changed. */
import type { GoalChecks, WorkDetails } from "./goal.js"
import { PROPOSED_STATUSES, type Proposals } from "./proposals.js"
import type { ProposedStatus, WorkFlag, WorkItem, WorkMapPayload } from "./types.js"

const tool = (name: string, description: string, properties: Record<string, object> = {}, required: string[] = []) => ({
  type: "function" as const,
  name,
  description,
  parameters: { type: "object" as const, properties, required },
})
const text = (description: string) => ({ type: "string", description })

/** In the realtime API's form. */
export const MISTRO_TOOLS = [
  tool("work_overview", "The whole at a glance: counts, everything that needs a look and why, the load on the models, and which tools cannot be seen. Call this for questions about how things are going."),
  tool("find_work", "Lists work, at most 25 pieces. All filters are optional.", {
    query: text("Words in the title, project or branch"),
    stage: { type: "string", enum: ["idea", "planned", "building", "review", "done"] },
    model: text("Only work done with this model"),
    running: { type: "boolean", description: "Only work with (true) or without (false) someone on it now" },
  }),
  tool("work_details", "Everything known about one piece of work: what was asked for, files changed, evidence, last report, overlaps and dependencies.", { work: text("Its id, or its title") }, ["work"]),
  tool("check_goal", "Sets one piece of work against what was asked for. Takes a while. Use it when asked whether work is on track or complete.", { work: text("Its id, or its title") }, ["work"]),
  tool(
    "propose_status",
    "Asks the owner to change the state of one or more NomadWorks tasks. It changes nothing: the owner has to approve it on the Mistro Control page. Only for tasks, not sessions.",
    {
      tasks: { type: "array", items: { type: "string" }, description: "Ids or titles of the tasks" },
      status: { type: "string", enum: [...PROPOSED_STATUSES] },
      reason: text("One sentence for the owner"),
    },
    ["tasks", "status", "reason"],
  ),
]
export const isMistroTool = (name: string) => MISTRO_TOOLS.some((entry) => entry.name === name)

export interface ToolDeps {
  read: () => Promise<WorkMapPayload>
  details: (id: string) => Promise<WorkDetails | null>
  goals: Pick<GoalChecks, "check">
  proposals: Pick<Proposals, "add">
  statusOf: (taskId: string) => Promise<string | null>
}

/** Flags that are about something wrong. `waitingOn` is only a queue. */
const wrong = (flags: WorkFlag[]) => flags.filter((flag) => flag !== "waitingOn")

const short = (item: WorkItem) => ({
  id: item.id,
  title: item.title.slice(0, 120),
  project: item.project,
  tool: item.tool,
  stage: item.stage,
  ...(item.running ? { running: true } : {}),
  ...(item.flags.length ? { marks: item.flags } : {}),
  ...(item.waitingFor.length ? { waitingFor: item.waitingFor } : {}),
  ...(item.branch ? { branch: item.branch } : {}),
  ...(item.model ? { model: item.model } : {}),
  ...(item.updatedAt ? { lastMoved: item.updatedAt } : {}),
})

export function overviewOf(map: WorkMapPayload) {
  const count = (test: (item: WorkItem) => boolean) => map.items.filter(test).length
  const attention = map.items.filter((item) => wrong(item.flags).length > 0)
  return {
    now: new Date(map.updatedAt).toISOString(),
    total: map.items.length,
    running: count((item) => item.running),
    byStage: Object.fromEntries(["idea", "planned", "building", "review", "done"].map((stage) => [stage, count((item) => item.stage === stage)])),
    projects: [...new Set(map.items.map((item) => item.project))],
    waitingForOtherWork: count((item) => item.flags.includes("waitingOn")),
    needsALook: attention.slice(0, 20).map(short),
    needsALookInAll: attention.length,
    overlaps: map.overlaps.slice(0, 10).map(({ files, ...rest }) => ({ ...rest, files: files.slice(0, 3) })),
    models: map.models.slice(0, 12),
    cannotSee: map.sources.filter((source) => source.state !== "connected").map((source) => `${source.tool}: ${source.state}`),
  }
}

/** Finds the work a person or model means. */
export function findOne(items: readonly WorkItem[], wanted: string): WorkItem | WorkItem[] {
  const needle = wanted.trim().toLowerCase()
  const exact = items.filter((item) => item.id.toLowerCase() === needle || item.id.toLowerCase() === `nomadworks:${needle}`)
  if (exact.length === 1) return exact[0]!
  const titled = items.filter((item) => item.title.toLowerCase() === needle)
  if (titled.length === 1) return titled[0]!
  const near = needle ? items.filter((item) => item.title.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle)) : []
  return near.length === 1 ? near[0]! : near
}

export async function runMistroTool(deps: ToolDeps, name: string, argumentsText: string): Promise<string> {
  let args: Record<string, unknown>
  try {
    args = (JSON.parse(argumentsText || "{}") as Record<string, unknown> | null) ?? {}
  } catch {
    return JSON.stringify({ error: "The arguments are not JSON." })
  }
  return JSON.stringify(await run(deps, name, args))
}

async function run(deps: ToolDeps, name: string, args: Record<string, unknown>): Promise<unknown> {
  const map = await deps.read()
  const pick = (wanted: unknown) => {
    const found = findOne(map.items, String(wanted ?? ""))
    if (!Array.isArray(found)) return { item: found }
    return { error: found.length ? "More than one fits. Ask which is meant." : "No such work on the map.", wanted, fits: found.slice(0, 8).map(({ id, title }) => ({ id, title })) }
  }

  if (name === "work_overview") return overviewOf(map)

  if (name === "find_work") {
    const words = String(args.query ?? "").toLowerCase().split(/\s+/).filter(Boolean)
    const fits = map.items.filter((item) => {
      const haystack = `${item.title} ${item.project} ${item.branch ?? ""} ${item.id}`.toLowerCase()
      if (!words.every((word) => haystack.includes(word))) return false
      if (args.stage && item.stage !== args.stage) return false
      if (args.model && !item.model?.toLowerCase().includes(String(args.model).toLowerCase())) return false
      return typeof args.running !== "boolean" || item.running === args.running
    })
    return { found: fits.length, work: fits.slice(0, 25).map(short) }
  }

  if (name === "work_details" || name === "check_goal") {
    const picked = pick(args.work)
    if (!picked.item) return picked
    const { item } = picked
    if (name === "check_goal") return (await deps.goals.check(item.id)) ?? { verdict: "unclear", reason: "There is no stated goal, or nothing done yet to set against it." }
    const details = await deps.details(item.id)
    return {
      ...short(item),
      openFiles: item.openFiles,
      usualDaysForThisSize: item.typicalDays,
      begun: item.createdAt,
      overlaps: map.overlaps.filter((overlap) => overlap.a === item.id || overlap.b === item.id),
      askedFor: details?.goal?.slice(0, 2500),
      files: details?.files.slice(0, 30),
      evidence: details?.evidence?.slice(0, 1500),
      lastReport: details?.latest?.slice(-1500),
      goalCheck: item.goal,
    }
  }

  if (name === "propose_status") {
    const status = args.status as ProposedStatus
    if (!PROPOSED_STATUSES.includes(status)) return { error: `The state has to be one of: ${PROPOSED_STATUSES.join(", ")}` }
    const picked = (Array.isArray(args.tasks) ? args.tasks : [args.tasks]).slice(0, 30).map(pick)
    const problem = picked.find((entry) => !entry.item)
    if (problem) return problem
    const items = [...new Set(picked.map((entry) => entry.item!))]
    const session = items.find((item) => item.tool !== "nomadworks")
    if (session) return { error: `"${session.title}" is not a NomadWorks task. Its state follows from its files and cannot be set.` }
    const changes = await Promise.all(
      items.map(async (item) => {
        const taskId = item.id.slice("nomadworks:".length)
        return { taskId, title: item.title, from: (await deps.statusOf(taskId)) ?? "", to: status }
      }),
    )
    const needed = changes.filter((change) => change.from && change.from !== status)
    if (needed.length === 0) return { error: "These tasks are in that state already." }
    deps.proposals.add(needed, String(args.reason ?? ""))
    return { waitingForApproval: needed.map(({ title, from, to }) => ({ title, from, to })), note: "Nothing has changed yet. The owner approves it on the Mistro Control page." }
  }
  return { error: `There is no tool called ${name}.` }
}
