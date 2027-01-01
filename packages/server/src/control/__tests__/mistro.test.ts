import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test"
import Fastify from "fastify"
import fs from "fs"
import os from "os"
import path from "path"
import { setOwnerSession } from "../../server/ws-socket-registry"
import { parseTaskFile } from "../../server/routes/nomadworks-bridge-tasks"
import { registerControlRoutes } from "../../server/routes/control"
import { NoBrainError, type Brain, type BrainMessage, type Thought } from "../brain"
import { listEvidence, readEvidence } from "../evidence"
import { parseGoalAnswer } from "../goal"
import { createControl } from "../index"
import { changeTaskStatus, withStatus } from "../task-status"
import { findOne } from "../tools"
import { isMistroSession, recordSpeech, runVoiceTool, setMistro, setMistroSession, voiceTools } from "../voice"
import { voiceToolRefusal } from "../../plugins/tokidapp/concierge/voice-tool-guard"

const A = "TASK-2026-12-05-001"
const B = "TASK-2026-12-05-002-next"
let dir: string
let folders: { todo: string; blocked: string; done: string }
let thoughts: Array<Thought | Error>
let asked: Array<{ messages: BrainMessage[]; tools: number }>
let changes: number

const brain: Brain = async (messages, tools = []) => {
  asked.push({ messages: structuredClone(messages), tools: tools.length })
  const next = thoughts.shift() ?? { text: "ok", calls: [] }
  if (next instanceof Error) throw next
  return next
}
const call = (name: string, args: object): Thought => ({ text: "", calls: [{ id: `c-${name}`, name, arguments: JSON.stringify(args) }] })
const file = (lane: keyof typeof folders, id: string) => path.join(folders[lane], `${id}.md`)
const lanes = () => Object.entries(folders).flatMap(([lane, folder]) => fs.readdirSync(folder).map((name) => ({ lane, id: name.slice(0, -3), file: path.join(folder, name) })))
const statusIn = (text: string) => /^status: (.*)$/m.exec(text)![1]!

function control() {
  return createControl({
    conversations: () => [],
    opencode: { listWorkspaces: () => [], getPort: () => undefined, getAuthorization: () => undefined },
    codenomad: { store: { listSessions: () => [], readHistory: () => [] } as never, isRunning: () => false },
    tasks: {
      root: dir,
      file: (id) => lanes().find((entry) => entry.id === id)?.file ?? null,
      list: async () => lanes().map(({ lane, id, file: at }) => ({ ...parseTaskFile(fs.readFileSync(at, "utf8"), id, lane as never)!, title: `Title ${id.slice(16)}` })),
    },
    modelLoad: () => [],
    claudeCode: { read: async () => null },
    cursor: async () => null,
    ollama: async () => null,
    folders,
    evidenceOf: async () => "All parts built",
    loadThread: async () => [],
    onChange: () => (changes += 1),
    think: brain,
  })
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mistro-"))
})
afterAll(() => {
  setMistro(null)
  fs.rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  folders = { todo: path.join(dir, "todo"), blocked: path.join(dir, "blocked"), done: path.join(dir, "done") }
  for (const folder of Object.values(folders)) {
    fs.rmSync(folder, { recursive: true, force: true })
    fs.mkdirSync(folder, { recursive: true })
  }
  fs.writeFileSync(file("todo", A), `---\nid: ${A}\nstatus: in_progress # by hand\n---\n\n# Build the ledger\n`)
  fs.writeFileSync(file("todo", B), `---\nid: ${B}\nstatus: queued\n---\nNext\n`)
  thoughts = []
  asked = []
  changes = 0
})

describe("task files", () => {
  const text = "---\ntitle: 'Keep: this'   # and this\nstatus: active (since May)\ncompletedAt: x\n---\n\nBody $& stays\n"
  const at = new Date("2026-12-31T10:00:00Z")

  it("changes its own lines and nothing else", () => {
    const first = withStatus(text, "blocked", "in_progress", "Waits for\nthe $1 key", at)
    expect(first).toBe(
      "---\ntitle: 'Keep: this'   # and this\nstatus: blocked\nupdatedAt: 2026-12-31T10:00:00.000Z\n---\n\nBody $& stays\n\n## Status changes\n\n- 2026-12-31T10:00:00.000Z: in_progress → blocked, approved in Mistro Control. Waits for the $1 key\n",
    )
    const second = withStatus(first, "completed", "blocked", "", at)
    expect(second.match(/## Status changes/g)).toHaveLength(1)
    expect(second.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(2)
    expect(second).toContain("completedAt: 2026-12-31T10:00:00.000Z")
    expect(() => withStatus("no header", "done" as never, "", "")).toThrow()
  })

  it("moves the file to the folder of its state, and never over another", () => {
    changeTaskStatus(file("todo", A), folders, "blocked", "in_progress", "")
    expect(lanes().map(({ lane, id }) => [lane, id])).toEqual([["todo", B], ["blocked", A]])
    fs.writeFileSync(file("done", A), "other")
    expect(() => changeTaskStatus(file("blocked", A), folders, "completed", "blocked", "")).toThrow()
    expect(fs.readFileSync(file("done", A), "utf8")).toBe("other")
    expect(fs.existsSync(file("blocked", A))).toBe(true)
  })
})

describe("asking", () => {
  it("uses its tools, and a proposal changes nothing until it is approved", async () => {
    const { mistro } = control()
    thoughts = [call("propose_status", { tasks: [A, "next"], status: "blocked", reason: "No key" }), { text: "I asked for your approval.", calls: [] }]
    expect(await mistro.ask("Block them")).toBe("I asked for your approval.")
    expect(asked[0]!.messages[0]!.content).toContain('"total":2')
    expect(asked[1]!.messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "c-propose_status" })
    expect(asked[1]!.messages.at(-1)!.content).toContain("Nothing has changed yet")
    const { proposals, turns, busy } = mistro.state()
    expect([proposals.length, turns.map((turn) => turn.role), busy]).toEqual([1, ["owner", "mistro"], false])
    expect(lanes().every(({ lane }) => lane === "todo")).toBe(true)

    // One of them moved on by itself meanwhile.
    fs.writeFileSync(file("todo", B), "---\nstatus: review\n---\n")
    expect(await mistro.answerProposal(proposals[0]!.id, true)).toEqual({ failed: [{ title: "Title 002-next", reason: "changed" }] })
    expect(lanes().map(({ lane, id }) => [lane, id])).toEqual([["todo", B], ["blocked", A]])
    expect(await mistro.answerProposal(proposals[0]!.id, true)).toBeNull()
    expect(await mistro.instructions()).toContain("(could not be changed)")
  })

  it("a refused proposal is gone, and asking again replaces the question", async () => {
    const { mistro } = control()
    await mistro.runTool("propose_status", JSON.stringify({ tasks: [A], status: "review", reason: "" }))
    await mistro.runTool("propose_status", JSON.stringify({ tasks: [A], status: "completed", reason: "" }))
    const [proposal, ...others] = mistro.state().proposals
    expect([proposal!.changes[0]!.to, others]).toEqual(["completed", []])
    expect(await mistro.answerProposal(proposal!.id, false)).toEqual({ failed: [] })
    expect(statusIn(fs.readFileSync(file("todo", A), "utf8"))).toStartWith("in_progress")
    expect(mistro.state().proposals).toEqual([])
  })

  it("answers wrong calls instead of failing, and stops a model that only calls tools", async () => {
    const { mistro } = control()
    for (const [name, args] of [["propose_status", '{"tasks":["zzz"],"status":"review"}'], ["propose_status", `{"tasks":["${A}"],"status":"gone"}`], ["work_details", "not json"], ["rm", "{}"], ["propose_status", `{"tasks":["title"],"status":"review"}`]] as const) {
      expect(JSON.parse(await mistro.runTool(name, args)).error).toBeString()
    }
    expect(mistro.state().proposals).toEqual([])
    thoughts = [...Array.from({ length: 6 }, () => call("work_overview", {})), { text: "Enough.", calls: [] }]
    expect(await mistro.ask("?")).toBe("Enough.")
    expect(asked.at(-1)!.tools).toBe(0)
  })
})

it("finds work by id, title or part of it", () => {
  const items = [{ id: "nomadworks:T-1", title: "Ledger" }, { id: "x:2", title: "Ledger screens" }] as never[]
  expect(findOne(items, "t-1")).toBe(items[0]!)
  expect(findOne(items, "ledger")).toBe(items[0]!)
  expect(findOne(items, "screens")).toBe(items[1]!)
  expect(findOne(items, "ledg")).toHaveLength(2)
  expect(findOne(items, "")).toEqual([])
})

describe("goal", () => {
  it("reads the answer out of what the model wraps around it", () => {
    expect(parseGoalAnswer('Sure!\n```json\n{"verdict":"drifting","reason":"Other page","missing":["export",3]}\n```')).toEqual({ verdict: "drifting", reason: "Other page", missing: ["export"] })
    for (const bad of ["", "no", "{}", '{"verdict":"great"}', "} {"]) expect(parseGoalAnswer(bad)).toBeNull()
  })

  it("marks work that leaves its goal, until the work moves", async () => {
    const parts = control()
    thoughts = [{ text: '{"verdict":"drifting","reason":"r","missing":[]}', calls: [] }]
    expect((await parts.checkGoal(`nomadworks:${A}`, "de"))?.verdict).toBe("drifting")
    expect(asked[0]!.messages[0]!.content).toMatch(/Build the ledger[\s\S]*All parts built[\s\S]*language: de/)
    const item = async () => (await parts.read()).items.find((entry) => entry.id === `nomadworks:${A}`)!
    expect((await item()).flags).toContain("drift")
    changeTaskStatus(file("todo", A), folders, "review", "in_progress", "")
    await parts.checkGoal("nothing")
    expect((await item()).goal).toBeUndefined()
  })
})

it("evidence folders go by the task's number", async () => {
  const root = path.join(dir, "evidences")
  fs.mkdirSync(path.join(root, B), { recursive: true })
  fs.mkdirSync(path.join(root, "TASK-2026-12-05-0021"))
  fs.writeFileSync(path.join(root, B, "log.txt"), "")
  expect(await readEvidence(root, "TASK-2026-12-05-002")).toBe("No summary. Files: log.txt")
  expect(await readEvidence(root, "TASK-2026-12-05-00")).toBeUndefined()
  expect(await listEvidence(path.join(dir, "none"))).toEqual([])
})

describe("voice", () => {
  it("only Mistro's sessions get its tools, and they get no others", async () => {
    const { mistro } = control()
    setMistro(mistro)
    const usual = [{ name: "git_commit_push" }]
    expect(voiceTools("voice_o", usual, "chat")).toBe(usual)
    expect(await runVoiceTool("voice_o", "work_overview", "{}")).toBeNull()
    expect(setMistroSession("voice_o", true)).toBe(true)
    expect(setMistroSession("voice_o", true)).toBe(false)
    expect(voiceTools("voice_o", usual, "chat")[0]).toMatchObject({ type: "function", function: { name: "work_overview" } } as never)
    expect(voiceTools("voice_o", usual, "realtime")[0]!.name).toBe("work_overview")
    expect(await runVoiceTool("voice_o", "read_file", "{}")).toBe("Mistro cannot do that.")
    expect(voiceToolRefusal("propose_status", "voice_guest")).toContain("Only the owner")
    setOwnerSession("voice_o", true)
    expect(voiceToolRefusal("propose_status", "voice_o")).toBeNull()
    await runVoiceTool("voice_o", "propose_status", JSON.stringify({ tasks: [A], status: "review", reason: "" }))
    expect(mistro.state().proposals).toHaveLength(1)
    expect(statusIn(fs.readFileSync(file("todo", A), "utf8"))).toStartWith("in_progress")
  })

  it("keeps what is said, however the engine sends it", () => {
    const { mistro } = control()
    setMistro(mistro)
    setMistroSession("voice_o", true)
    const sent: string[] = []
    const socket = recordSpeech("voice_o", { send: (message: string) => void sent.push(message) })
    const say = (message: object) => socket.send(JSON.stringify(message))
    say({ type: "user_transcript", content: "How is it going?" })
    say({ type: "stream", delta: "Two " })
    say({ type: "stream", delta: "things." })
    say({ type: "voice_stream_complete" })
    say({ type: "stream", content: "Ultron's own copy" })
    say({ type: "message", content: "One is blocked." })
    say({ type: "message", content: "⚠️ Switched engine" })
    say({ type: "voice_stream_complete" })
    socket.send("raw")
    expect(mistro.state().turns.map((turn) => [turn.role, turn.text])).toEqual([["owner", "How is it going?"], ["mistro", "Two things."], ["mistro", "One is blocked."]])
    expect(sent).toHaveLength(9)
    setMistroSession("voice_o", false)
    say({ type: "user_transcript", content: "Not for Mistro" })
    expect(mistro.state().turns).toHaveLength(3)
    expect(isMistroSession("voice_o")).toBe(false)
  })
})

it("the routes answer, approve once, and say when no model is there", async () => {
  const parts = control()
  const app = Fastify()
  registerControlRoutes(app, { control: parts })
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload })
  expect((await post("/api/control/mistro", { text: " " })).statusCode).toBe(400)
  expect((await post("/api/control/mistro", { text: "Hi" })).json().turns).toHaveLength(2)
  thoughts = [new NoBrainError("down")]
  expect((await post("/api/control/mistro", { text: "Hi" })).statusCode).toBe(503)
  expect((await app.inject("/api/control/mistro")).json()).toMatchObject({ busy: false, turns: [{ text: "Hi" }, { text: "ok" }] })
  await parts.mistro.runTool("propose_status", JSON.stringify({ tasks: [A], status: "completed", reason: "" }))
  const [{ id }] = parts.mistro.state().proposals as [{ id: string }]
  expect((await post(`/api/control/proposals/${id}`, {})).statusCode).toBe(400)
  expect((await post(`/api/control/proposals/${id}`, { approve: true })).json()).toEqual({ failed: [] })
  expect((await post(`/api/control/proposals/${id}`, { approve: true })).statusCode).toBe(404)
  expect((await app.inject("/api/control/map")).json().items.find((item: { id: string }) => item.id.endsWith(A)).stage).toBe("done")
  expect((await app.inject({ method: "DELETE", url: "/api/control/mistro" })).json().turns).toEqual([])
  expect(changes).toBeGreaterThan(0)
})
