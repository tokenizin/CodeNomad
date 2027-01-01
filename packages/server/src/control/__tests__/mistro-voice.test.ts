/** A spoken turn with Mistro through the real voice socket and Ultron pipeline; only Ultron itself is a stand-in. */
import { afterAll, beforeAll, expect, it, mock } from "bun:test"
import { EventEmitter } from "events"
import { Mistro } from "../assistant"
import { Proposals } from "../proposals"
import type { WorkMapPayload } from "../types"
import { setMistro } from "../voice"
import { attachVoiceSocket } from "../../server/routes/tokidapp-voice-socket"
import { pcm16ToWav } from "../../plugins/tokidapp/concierge/ultron-client"

const originalFetch = globalThis.fetch
const chats: Array<{ messages: Array<{ role: string; content: string }>; tools?: Array<{ function: { name: string } }> }> = []
const replies = [
  { tool_calls: [{ index: 0, id: "1", type: "function", function: { name: "propose_status", arguments: '{"tasks":["Ledger"],"status":"blocked","reason":"No key"}' } }] },
  { tool_calls: [{ index: 0, id: "2", type: "function", function: { name: "read_file", arguments: '{"path":"/etc/passwd"}' } }] },
  { content: "I asked for your approval." },
]

class FakeSocket extends EventEmitter {
  readyState = 1
  sent: Array<Record<string, unknown>> = []
  send(message: string) {
    this.sent.push(JSON.parse(message))
  }
  close() {}
}

beforeAll(() => {
  globalThis.fetch = mock(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    if (url.includes("/chat/completions")) {
      chats.push(JSON.parse(String(init?.body)))
      const delta = replies.shift() ?? { content: "Fine." }
      return new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`)
    }
    if (url.includes("transcribe")) return Response.json({ text: "Please mark the ledger as blocked" })
    if (url.includes("synthesize")) return new Response(new Uint8Array(pcm16ToWav(Buffer.alloc(480))))
    return Response.json({ ok: true })
  }) as never
})
afterAll(() => {
  globalThis.fetch = originalFetch
  setMistro(null)
})

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(done()).toBe(true)
}

it("a spoken request only leaves a proposal, and the next turn still knows what was said", async () => {
  const applied: string[] = []
  const item = { id: "nomadworks:T-1", tool: "nomadworks", title: "Ledger", project: "app", stage: "building", running: false, flags: [], dependsOn: [], waitingFor: [], openFiles: 0 }
  const map = { updatedAt: 1, items: [item], hidden: 0, overlaps: [], models: [], sources: [] } as unknown as WorkMapPayload
  const statusOf = async () => "in_progress"
  const proposals = new Proposals({ statusOf, apply: (id) => void applied.push(id) })
  const mistro = new Mistro({
    think: async () => ({ text: "", calls: [] }),
    proposals,
    onChange: () => {},
    tools: { read: async () => map, details: async () => null, goals: { check: async () => null }, proposals, statusOf },
  })
  setMistro(mistro)

  const ws = new FakeSocket()
  attachVoiceSocket(ws as never, "owner-1")
  const say = (message: object) => ws.emit("message", JSON.stringify(message), false)
  const speak = async () => {
    const before = ws.sent.filter((message) => message.type === "voice_ready").length
    say({ type: "voice_start", engine: "ultron", role: "mistro" })
    await until(() => ws.sent.filter((message) => message.type === "voice_ready").length > before)
    const pcm = Buffer.alloc(24000)
    for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(i % 4 ? 8000 : -8000, i)
    say({ type: "audio", data: pcm.toString("base64") })
  }

  await speak()
  await until(() => mistro.state().turns.length === 2)
  expect(mistro.state().turns.map((turn) => [turn.role, turn.text])).toEqual([["owner", "Please mark the ledger as blocked"], ["mistro", "I asked for your approval."]])
  expect(chats[0]!.messages[0]!.content).toContain("You are Mistro")
  expect(chats[0]!.tools!.map((tool) => tool.function.name)).toEqual(["work_overview", "find_work", "work_details", "check_goal", "propose_status"])
  expect(chats[1]!.messages.at(-1)!.content).toContain("Nothing has changed yet")
  expect(chats[2]!.messages.at(-1)!.content).toContain("Mistro cannot do that.")
  expect(proposals.list()).toHaveLength(1)
  expect(applied).toEqual([])

  // The engine starts afresh for every utterance.
  await speak()
  await until(() => mistro.state().turns.length === 4)
  expect(chats.at(-1)!.messages[0]!.content).toContain("Mistro: I asked for your approval.")

  // Someone else is spoken to next: not Mistro, and not written down with it.
  say({ type: "voice_start", engine: "ultron" })
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(mistro.state().turns).toHaveLength(4)
  ws.emit("close")
}, 15_000)
