import { describe, expect, it } from "bun:test"
import Fastify from "fastify"
import { SignJWT } from "jose"
import { registerAuthRoutes } from "../../server/routes/auth"
import { StarGuardJwtHandler } from "../starguard-jwt"
import { CODENOMAD_HANDOFF_AUDIENCE, exchangeStarGuardHandoff } from "../starguard-handoff"

const SECRET = "test-starguard-auth-secret-dont-use-in-prod-12345678"
const PORTAL = "https://www.tokenizin.com"
// Compact-JWT shaped; the exchange is mocked so only the shape matters here.
const HANDOFF = "aaa.bbb.ccc"

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

async function sessionJwt() {
  return new SignJWT({ userId: "u1", walletAddress: "0xabc", role: "ADMIN", email: "a@b.co" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(SECRET))
}

describe("exchangeStarGuardHandoff", () => {
  it("posts the handoff + audience to the portal and returns the session token", async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return json({ sessionToken: "sess.tok.en", audience: CODENOMAD_HANDOFF_AUDIENCE })
    }) as unknown as typeof fetch

    expect(await exchangeStarGuardHandoff(HANDOFF, { portalBaseUrl: `${PORTAL}/`, fetchImpl })).toBe("sess.tok.en")
    expect(seen?.url).toBe(`${PORTAL}/api/sso/exchange`)
    expect(seen?.init.method).toBe("POST")
    expect(JSON.parse(String(seen?.init.body))).toEqual({ handoffToken: HANDOFF, audience: "codeNomad" })
  })

  it("returns null without calling the portal for a malformed handoff", async () => {
    let calls = 0
    const fetchImpl = (async () => (calls++, json({ sessionToken: "x" }))) as unknown as typeof fetch
    for (const bad of ["", "   ", "not-a-jwt", "a.b", "a.b.c.d", `${"a".repeat(5000)}.b.c`]) {
      expect(await exchangeStarGuardHandoff(bad, { portalBaseUrl: PORTAL, fetchImpl })).toBeNull()
    }
    expect(calls).toBe(0)
  })

  it("returns null on portal rejection, bad body, wrong audience, network error and timeout", async () => {
    const cases: Array<typeof fetch> = [
      (async () => json({ error: "Handoff token already used" }, 401)) as unknown as typeof fetch,
      (async () => json({ error: "Too many requests" }, 429)) as unknown as typeof fetch,
      (async () => json({}, 200)) as unknown as typeof fetch,
      (async () => json({ sessionToken: 5 }, 200)) as unknown as typeof fetch,
      (async () => json({ sessionToken: "x.y.z", audience: "blog" }, 200)) as unknown as typeof fetch,
      (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch,
      (async () => {
        throw new Error("ECONNREFUSED")
      }) as unknown as typeof fetch,
      ((_url: string, init: RequestInit) =>
        new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch,
    ]
    for (const fetchImpl of cases) {
      expect(await exchangeStarGuardHandoff(HANDOFF, { portalBaseUrl: PORTAL, fetchImpl, timeoutMs: 20 })).toBeNull()
    }
  })
})

describe("GET /auth/starguard with ?handoff=", () => {
  function build(fetchImpl: typeof fetch) {
    const created: string[] = []
    const cookies: string[] = []
    const authManager = {
      getSessionFromRequest: () => null,
      getStatus: () => ({ username: "fallback" }),
      isDevAutoLoginEnabled: () => false,
      issueAutoLoginTicket: () => null,
      createSession: (username: string) => (created.push(username), { id: "sid-1" }),
      setSessionCookieWithOptions: (_reply: unknown, id: string) => void cookies.push(id),
    }
    const app = Fastify({ logger: false })
    registerAuthRoutes(app, {
      authManager: authManager as never,
      starGuardJwtHandler: new StarGuardJwtHandler(SECRET, { debug() {}, info() {}, warn() {}, error() {} } as never),
    })
    const original = globalThis.fetch
    globalThis.fetch = fetchImpl
    return { app, created, cookies, restore: () => void (globalThis.fetch = original) }
  }

  it("refuses a portal handoff and sends the visitor to the password login", async () => {
    let calls = 0
    const { app, created, cookies, restore } = build((async () => {
      calls++
      return json({ sessionToken: "sess.tok.en", audience: "codeNomad" })
    }) as unknown as typeof fetch)
    try {
      const res = await app.inject({ method: "GET", url: `/auth/starguard?handoff=${HANDOFF}&audience=codeNomad` })
      expect(res.statusCode).toBe(302)
      expect(res.headers.location).toBe("/login")
      expect(created).toEqual([])
      expect(cookies).toEqual([])
      expect(calls).toBe(0)
    } finally {
      restore()
    }
  })

  it("sends a legacy ?starguard_token= to /login without creating a session", async () => {
    const jwt = await sessionJwt()
    const { app, created, restore } = build((async () => json({}, 500)) as unknown as typeof fetch)
    try {
      const legacy = await app.inject({ method: "GET", url: `/auth/starguard?starguard_token=${jwt}` })
      expect(legacy.statusCode).toBe(302)
      expect(legacy.headers.location).toBe("/login")
      expect(created).toEqual([])

      const none = await app.inject({ method: "GET", url: "/auth/starguard" })
      expect(none.statusCode).toBe(302)
      expect(none.headers.location).toBe("/login")
    } finally {
      restore()
    }
  })

  it("GET /login shows the password page instead of bouncing to the portal", async () => {
    const { app, restore } = build((async () => json({}, 500)) as unknown as typeof fetch)
    try {
      const res = await app.inject({
        method: "GET",
        url: "/login?starguard_token=not-a-site-login",
        headers: { "x-forwarded-for": "203.0.113.10" },
        remoteAddress: "203.0.113.10",
      })
      expect(res.statusCode).toBe(200)
      expect(res.headers.location).toBeUndefined()
      expect(res.body).toContain("Username")
      expect(res.body).toContain("Password")
    } finally {
      restore()
    }
  })
})
