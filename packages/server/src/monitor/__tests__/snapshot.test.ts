import { afterEach, describe, expect, spyOn, test } from "bun:test"
import Fastify from "fastify"
import type { PendingAsk } from "../../local-engine/pending-asks"
import { registerChannelMonitorRoutes } from "../../server/routes/channel-monitor"
import { ChannelMonitorService } from "../service"

const ask: PendingAsk = { sessionKey: "s1", requestId: "per_1", kind: "permission", since: 1_700_000_000_000 }

/** Every channel is unreachable, so ultron and wa each raise an alert. */
const offline = () => spyOn(globalThis, "fetch").mockImplementation((() => Promise.reject(new Error("offline"))) as never)

function monitor(asks: PendingAsk[] = []) {
  let published = 0
  const service = new ChannelMonitorService({
    eventBus: { publish: () => void (published += 1) } as never,
    nomadworks: false,
    localAsks: { list: () => asks, read: () => undefined, answer: () => false, onChange: () => () => {} },
  })
  return { service, published: () => published }
}

let fetchSpy: ReturnType<typeof offline> | null = null
afterEach(() => fetchSpy?.mockRestore())

describe("monitor snapshot", () => {
  test("the conversations route carries asks, including one opened since the last poll", async () => {
    fetchSpy = offline()
    const asks: PendingAsk[] = []
    const { service } = monitor(asks)
    const app = Fastify()
    registerChannelMonitorRoutes(app, { channelMonitor: service })
    const inbox = async () => (await app.inject("/api/monitor/conversations")).json().inbox

    expect(await inbox()).toEqual([])
    asks.push(ask)
    expect(await inbox()).toMatchObject([{ conversationId: "codenomad:s1", kind: "permission" }])
    asks.pop()
    expect(await inbox()).toEqual([])
    await app.close()
  })

  test("an alert that stays open keeps its id and the time it was first seen", async () => {
    fetchSpy = offline()
    const { service } = monitor()
    const first = (await service.refresh()).alerts
    await Bun.sleep(5)
    const second = (await service.refresh()).alerts
    expect(first.length).toBeGreaterThan(0)
    expect(second.map(({ id, at }) => ({ id, at }))).toEqual(first.map(({ id, at }) => ({ id, at })))
  })

  test("a refresh during a poll waits for that poll instead of returning old data", async () => {
    fetchSpy = offline()
    const { service, published } = monitor()
    const [poll, pressed] = await Promise.all([service.refresh(), service.refresh()])
    expect(pressed.updatedAt).toBeGreaterThan(0)
    expect(pressed).toBe(poll)
    expect(published()).toBe(1)
  })
})
