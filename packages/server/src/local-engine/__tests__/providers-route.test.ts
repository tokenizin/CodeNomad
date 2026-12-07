/**
 * SCR-2026-12-05-001 (T5) — integration test for `GET /api/local-engine/providers`.
 *
 * Verifies the redacting wrapper end-to-end: a mock engine serves a payload
 * containing a live API key; the route must return it raw to owner callers and
 * redacted (`"[redacted]"`, `hasKey: true`) to non-owner callers.
 *
 * Owner vs non-owner is driven by `isOwnerIdentity`:
 *   - No `starGuardJwtHandler` in deps + `CODENOMAD_OWNER_EMAILS` unset → owner (legacy).
 *   - `starGuardJwtHandler` present + caller sends no/invalid token → non-owner.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import Fastify from "fastify"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import fs from "node:fs"
import { registerLocalEngineRoutes } from "../../server/routes/local-engine"
import { StarGuardJwtHandler } from "../../auth/starguard-jwt"

const RAW_KEY = "oc_sk_test-0o8s-rgt-abcdef123456"

/** Mock engine: serves `/config/providers` with a payload containing the raw key. */
function startMockEngine(): { server: http.Server; port: number; close: () => Promise<void> } {
  const server = http.createServer((req, res) => {
    const url = (req.url ?? "").split("?")[0]
    if (url === "/config/providers") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({
          providers: [
            {
              id: "opencode",
              name: "OpenCode",
              source: "api",
              env: ["OPENCODE_API_KEY"],
              key: RAW_KEY,
              options: {
                baseURL: "https://opencode.ai/inference/openai/v1",
                headers: { Authorization: `Bearer ${RAW_KEY}`, "X-Custom": "xai-test-secret" },
              },
              models: {
                "opencode/ctx-1m": {
                  id: "opencode/ctx-1m",
                  name: "Ctx ~1.0M",
                  capabilities: { toolcall: true, reasoning: true, attachment: true, input: { image: true, video: false, audio: false } },
                },
              },
            },
          ],
          default: { opencode: "opencode/ctx-1m" },
        }),
      )
      return
    }
    res.writeHead(404)
    res.end("{}")
  })
  server.listen(0, "127.0.0.1")
  const port = (server.address() as AddressInfo).port
  return { server, port, close: () => new Promise((resolve) => server.close(() => resolve())) }
}

describe("GET /api/local-engine/providers (T5 redacting wrapper)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "providers-route-"))
  const dataDir = path.join(root, "data")
  const workspaceId = "ws-test"
  let engine: ReturnType<typeof startMockEngine>
  let app: ReturnType<typeof Fastify>
  const savedEnv: Record<string, string | undefined> = {}

  beforeAll(async () => {
    fs.mkdirSync(dataDir, { recursive: true })
    engine = startMockEngine()
  })

  afterAll(async () => {
    await app?.close().catch(() => {})
    await engine.close()
    for (const [k, v] of Object.entries(savedEnv)) v === undefined ? delete process.env[k] : (process.env[k] = v)
    fs.rmSync(root, { recursive: true, force: true })
  })

  function mockWorkspaceManager(port: number) {
    return {
      get: (id: string) =>
        id === workspaceId
          ? { id, path: root, name: "test", status: "ready", pid: 12345, port }
          : undefined,
      getInstancePort: (id: string) => (id === workspaceId ? port : undefined),
      getInstanceAuthorizationHeader: () => undefined,
      list: () => [{ id: workspaceId, path: root, name: "test", status: "ready", pid: 12345, port }],
    } as any
  }

  test("owner caller (no auth secret, no owner emails) receives the raw key", async () => {
    savedEnv.CODENOMAD_OWNER_EMAILS = process.env.CODENOMAD_OWNER_EMAILS
    delete process.env.CODENOMAD_OWNER_EMAILS
    app = Fastify()
    registerLocalEngineRoutes(app, {
      settings: { getOwner: () => undefined, getDataDir: () => dataDir } as any,
      workspaceManager: mockWorkspaceManager(engine.port),
      // No starGuardJwtHandler → callerIsOwner falls back to isOwnerIdentity({email:undefined})
      // which returns true when CODENOMAD_OWNER_EMAILS is unset (legacy single-owner).
    })
    await app.ready()
    try {
      const res = await app.inject({ method: "GET", url: `/api/local-engine/providers?workspaceId=${workspaceId}` })
      expect(res.statusCode).toBe(200)
      const body = JSON.parse(res.body)
      expect(body.providers[0].key).toBe(RAW_KEY)
      expect(body.providers[0].options.headers.Authorization).toBe(`Bearer ${RAW_KEY}`)
      expect(body.default.opencode).toBe("opencode/ctx-1m")
    } finally {
      if (savedEnv.CODENOMAD_OWNER_EMAILS !== undefined) process.env.CODENOMAD_OWNER_EMAILS = savedEnv.CODENOMAD_OWNER_EMAILS
      await app.close()
    }
  })

  test("non-owner caller (auth secret set, no token) receives redacted key + hasKey", async () => {
    savedEnv.CODENOMAD_OWNER_EMAILS = process.env.CODENOMAD_OWNER_EMAILS
    process.env.CODENOMAD_OWNER_EMAILS = "owner@example.com"
    app = Fastify()
    registerLocalEngineRoutes(app, {
      settings: { getOwner: () => undefined, getDataDir: () => dataDir } as any,
      workspaceManager: mockWorkspaceManager(engine.port),
      starGuardJwtHandler: new StarGuardJwtHandler("test-secret-1234567890", { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, child: () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }) } as any),
    })
    await app.ready()
    try {
      // No Authorization header → callerIsOwner returns false → non-owner.
      const res = await app.inject({ method: "GET", url: `/api/local-engine/providers?workspaceId=${workspaceId}` })
      expect(res.statusCode).toBe(200)
      const body = JSON.parse(res.body)
      expect(body.providers[0].key).toBe("[redacted]")
      expect(body.providers[0].hasKey).toBe(true)
      expect(body.providers[0].options.headers.Authorization).toBe("[redacted]")
      expect(body.providers[0].options.headers["X-Custom"]).toBe("[redacted]")
      // Capabilities survive redaction.
      expect(body.providers[0].models["opencode/ctx-1m"].capabilities.toolcall).toBe(true)
      expect(body.default.opencode).toBe("opencode/ctx-1m")
    } finally {
      if (savedEnv.CODENOMAD_OWNER_EMAILS === undefined) delete process.env.CODENOMAD_OWNER_EMAILS
      else process.env.CODENOMAD_OWNER_EMAILS = savedEnv.CODENOMAD_OWNER_EMAILS
      await app.close()
    }
  })

  test("returns 404 for an unknown workspace", async () => {
    app = Fastify()
    registerLocalEngineRoutes(app, {
      settings: { getOwner: () => undefined, getDataDir: () => dataDir } as any,
      workspaceManager: mockWorkspaceManager(engine.port),
    })
    await app.ready()
    try {
      const res = await app.inject({ method: "GET", url: "/api/local-engine/providers?workspaceId=does-not-exist" })
      expect(res.statusCode).toBe(404)
    } finally {
      await app.close()
    }
  })
})
