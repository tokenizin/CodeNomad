import type { AuthManager } from "../auth/manager.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { Logger } from "../logger.js"
import type { SideCarManager } from "../sidecars/manager.js"
import type { Socket } from "net"
import type { StarGuardJwtHandler } from "../auth/starguard-jwt.js"
import { isOwnerIdentity } from "../auth/owner-allowlist.js"
import { isWebSocketUpgradeRequest, rejectUpgrade } from "./http-proxy-utils.js"
import { proxyTargetRequest, proxyTargetWebSocketUpgrade } from "./http-proxy-core.js"

interface SideCarProxyDeps {
  sidecarManager: SideCarManager
  authManager: AuthManager
  starGuardJwtHandler?: StarGuardJwtHandler
  logger: Logger
}

interface SideCarWebSocketProxyDeps extends SideCarProxyDeps {
  authManager: AuthManager
}

export function registerSideCarProxyRoutes(app: FastifyInstance, deps: SideCarProxyDeps) {
  // ── Permission guard: only admin users and internal/loopback agents ──────
  const sidecarAuthGuard = async (request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    // 1. Loopback requests (internal agents / processes on the same machine) are always allowed.
    if (deps.authManager.isLoopbackRequest(request)) {
      return true
    }

    // 2. Check StarGuard JWT for admin role.
    const handler = deps.starGuardJwtHandler
    if (handler?.isEnabled()) {
      let token: string | null = null
      const authHeader = Array.isArray(request.headers.authorization)
        ? request.headers.authorization[0]
        : request.headers.authorization
      if (authHeader?.startsWith("Bearer ")) {
        token = authHeader.slice("Bearer ".length).trim()
      }
      if (!token) {
        const query = request.query as { starguard_token?: string; token?: string } | undefined
        token = query?.starguard_token?.trim() || query?.token?.trim() || null
      }
      if (token) {
        const payload = await handler.verify(token)
        if (payload && (payload.role === "ADMIN" || payload.role === "SUPER_ADMIN") && isOwnerIdentity(payload)) {
          return true
        }
      }
    }

    // 3. Deny.
    reply.code(403).send({ error: "Forbidden: admin or internal-agent access required for sidecar services" })
    return false
  }

  const proxyBaseHandler = async (
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ) => {
    // Trailing-slash redirect: /sidecars/:id → /sidecars/:id/
    // Without this, relative asset paths in proxied apps (Prisma Studio, pgweb, etc.)
    // resolve to /sidecars/assets/... instead of /sidecars/:id/assets/...
    const rawPath = request.raw.url ?? request.url ?? ""
    const pathOnly = rawPath.split("?")[0] ?? ""
    if (!pathOnly.endsWith("/")) {
      const search = rawPath.includes("?") ? rawPath.slice(rawPath.indexOf("?")) : ""
      reply.redirect(`${pathOnly}/${search}`, 301)
      return
    }

    if (!(await sidecarAuthGuard(request, reply))) return
    await proxySideCarRequest({
      request,
      reply,
      sidecarManager: deps.sidecarManager,
      logger: deps.logger,
      pathSuffix: "",
    })
  }

  const proxyWildcardHandler = async (
    request: FastifyRequest<{ Params: { id: string; "*": string } }>,
    reply: FastifyReply,
  ) => {
    if (!(await sidecarAuthGuard(request, reply))) return
    await proxySideCarRequest({
      request,
      reply,
      sidecarManager: deps.sidecarManager,
      logger: deps.logger,
      pathSuffix: request.params["*"] ?? "",
    })
  }

  app.all("/sidecars/:id", proxyBaseHandler)
  app.all("/sidecars/:id/*", proxyWildcardHandler)
}

export function setupSideCarWebSocketProxy(app: FastifyInstance, deps: SideCarWebSocketProxyDeps) {
  app.server.on("upgrade", (request, socket, head) => {
    const rawUrl = request.url ?? "/"
    const parsed = parseSideCarUpgradePath(rawUrl)
    if (!parsed) {
      return
    }

    void proxySideCarWebSocketUpgrade({
      request,
      socket: socket as Socket,
      head,
      sidecarId: parsed.sidecarId,
      incomingPath: parsed.pathname,
      search: parsed.search,
      sidecarManager: deps.sidecarManager,
      authManager: deps.authManager,
      starGuardJwtHandler: deps.starGuardJwtHandler,
      logger: deps.logger,
    })
  })
}

async function proxySideCarRequest(args: {
  request: FastifyRequest
  reply: FastifyReply
  sidecarManager: SideCarManager
  logger: Logger
  pathSuffix?: string
}) {
  const sidecarId = (args.request.params as { id?: string }).id ?? ""
  const sidecar = await args.sidecarManager.get(sidecarId)
  if (!sidecar) {
    args.reply.code(404).send({ error: "SideCar not found" })
    return
  }

  const pathname = (args.request.raw.url ?? args.request.url ?? "").split("?")[0] ?? ""
  const queryIndex = (args.request.raw.url ?? args.request.url ?? "").indexOf("?")
  const search = queryIndex >= 0 ? (args.request.raw.url ?? args.request.url ?? "").slice(queryIndex) : ""
  const pathSuffix = args.pathSuffix ?? ""
  const requestPath = pathSuffix ? `${args.sidecarManager.buildProxyBasePath(sidecarId)}/${pathSuffix.replace(/^\/+/, "")}` : args.sidecarManager.buildProxyBasePath(sidecarId)
  const targetPath = args.sidecarManager.buildTargetPath(sidecarId, requestPath, search)
  const targetOrigin = args.sidecarManager.buildTargetOrigin(sidecar)
  const targetUrl = `${targetOrigin}${targetPath}`
  args.logger.debug({ sidecarId: sidecar.id, targetUrl, pathname, prefixMode: sidecar.prefixMode }, "Proxying request to SideCar")

  await proxyTargetRequest({
    reply: args.reply,
    logger: args.logger,
    targetUrl,
    targetOrigin,
    logContext: { sidecarId: sidecar.id },
    errorMessage: "SideCar proxy failed",
    rewriteHeaders: (headers) => rewriteSideCarResponseHeaders(headers, sidecarId, targetOrigin, sidecar.prefixMode),
  })
}

function parseSideCarUpgradePath(rawUrl: string): { sidecarId: string; pathname: string; search: string } | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl, "http://localhost")
  } catch {
    return null
  }

  const match = parsed.pathname.match(/^\/sidecars\/([^/]+)(?:\/.*)?$/)
  if (!match) {
    return null
  }

  try {
    return {
      sidecarId: decodeURIComponent(match[1] ?? ""),
      pathname: parsed.pathname,
      search: parsed.search,
    }
  } catch {
    return null
  }
}

async function proxySideCarWebSocketUpgrade(args: {
  request: import("http").IncomingMessage
  socket: Socket
  head: Buffer
  sidecarId: string
  incomingPath: string
  search: string
  sidecarManager: SideCarManager
  authManager: AuthManager
  starGuardJwtHandler?: StarGuardJwtHandler
  logger: Logger
}) {
  const { request, socket, head, sidecarId, incomingPath, search, sidecarManager, authManager, starGuardJwtHandler, logger } = args

  if (!isWebSocketUpgradeRequest(request)) {
    rejectUpgrade(socket, 400, "Bad Request")
    return
  }

  // Permission guard: loopback (internal agents) OR admin StarGuard JWT.
  if (!authManager.isLoopbackRequest({ socket: { remoteAddress: request.socket.remoteAddress } } as FastifyRequest)) {
    let adminGranted = false
    if (starGuardJwtHandler?.isEnabled()) {
      const authHeader = Array.isArray(request.headers.authorization)
        ? request.headers.authorization[0]
        : request.headers.authorization
      const token = authHeader?.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : null
      if (token) {
        const payload = await starGuardJwtHandler.verify(token)
        if (payload && (payload.role === "ADMIN" || payload.role === "SUPER_ADMIN") && isOwnerIdentity(payload)) {
          adminGranted = true
        }
      }
    }
    if (!adminGranted) {
      rejectUpgrade(socket, 403, "Forbidden: admin or internal-agent access required for sidecar services")
      return
    }
  }

  const sidecar = await sidecarManager.get(sidecarId)
  if (!sidecar) {
    rejectUpgrade(socket, 404, "Not Found")
    return
  }

  const targetOrigin = sidecarManager.buildTargetOrigin(sidecar)
  const targetPath = sidecarManager.buildTargetPath(sidecarId, incomingPath, search)
  const targetUrl = new URL(`${targetOrigin}${targetPath}`)
  logger.debug({ sidecarId, targetUrl: targetUrl.toString(), prefixMode: sidecar.prefixMode }, "Proxying websocket to SideCar")

  proxyTargetWebSocketUpgrade({
    request,
    socket,
    head,
    targetUrl,
    logger,
    logContext: { sidecarId },
    proxyLabel: "SideCar",
  })
}

function rewriteSideCarResponseHeaders(
  headers: Record<string, string | string[] | undefined>,
  sidecarId: string,
  targetOrigin: string,
  prefixMode: "strip" | "preserve",
) {
  if (prefixMode === "preserve") {
    return headers
  }

  const next = { ...headers }
  const locationHeader = next.location
  const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader
  if (!location) {
    return next
  }

  const publicBase = `/sidecars/${encodeURIComponent(sidecarId)}`

  if (location.startsWith("/")) {
    next.location = `${publicBase}${location}`
    return next
  }

  try {
    const parsed = new URL(location)
    if (parsed.origin === targetOrigin) {
      next.location = `${publicBase}${parsed.pathname}${parsed.search}${parsed.hash}`
    }
  } catch {
    // Relative redirects should continue to resolve against the public sidecar path.
  }

  return next
}
