import type { AuthManager } from "../auth/manager.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { Logger } from "../logger.js"
import type { PreviewManager } from "../previews/manager.js"
import type { Socket } from "net"
import { buildFetchProxyHeaders, getHeaderValue, headersToRecord, isCssContentType, isHtmlContentType, isWebSocketUpgradeRequest, rejectUpgrade, rewritePreviewBodyUrls, shouldForwardRequestBody } from "./http-proxy-utils.js"
import { fetch } from "undici"
import { proxyTargetWebSocketUpgrade } from "./http-proxy-core.js"

interface PreviewProxyDeps {
  previewManager: PreviewManager
  logger: Logger
}

interface PreviewWebSocketProxyDeps extends PreviewProxyDeps {
  authManager: AuthManager
}

export function registerPreviewProxyRoutes(app: FastifyInstance, deps: PreviewProxyDeps) {
  const proxyBaseHandler = async (
    request: FastifyRequest<{ Params: { token: string } }>,
    reply: FastifyReply,
  ) => {
    await proxyPreviewRequest({
      request,
      reply,
      previewManager: deps.previewManager,
      logger: deps.logger,
      pathSuffix: "",
    })
  }

  const proxyWildcardHandler = async (
    request: FastifyRequest<{ Params: { token: string; "*": string } }>,
    reply: FastifyReply,
  ) => {
    await proxyPreviewRequest({
      request,
      reply,
      previewManager: deps.previewManager,
      logger: deps.logger,
      pathSuffix: request.params["*"] ?? "",
    })
  }

  app.all("/previews/:token", proxyBaseHandler)
  app.all("/previews/:token/*", proxyWildcardHandler)
}

export function setupPreviewWebSocketProxy(app: FastifyInstance, deps: PreviewWebSocketProxyDeps) {
  app.server.on("upgrade", (request, socket, head) => {
    const rawUrl = request.url ?? "/"
    const parsed = parsePreviewUpgradePath(rawUrl)
    if (!parsed) {
      return
    }

    void proxyPreviewWebSocketUpgrade({
      request,
      socket: socket as Socket,
      head,
      token: parsed.token,
      incomingPath: parsed.pathname,
      search: parsed.search,
      previewManager: deps.previewManager,
      authManager: deps.authManager,
      logger: deps.logger,
    })
  })
}

async function proxyPreviewRequest(args: {
  request: FastifyRequest
  reply: FastifyReply
  previewManager: PreviewManager
  logger: Logger
  pathSuffix?: string
}) {
  const token = (args.request.params as { token?: string }).token ?? ""
  const preview = args.previewManager.get(token)
  if (!preview) {
    args.reply.code(404).send({ error: "Preview not found" })
    return
  }

  const rawUrl = args.request.raw.url ?? args.request.url ?? ""
  const queryIndex = rawUrl.indexOf("?")
  const search = queryIndex >= 0 ? rawUrl.slice(queryIndex) : ""
  const pathSuffix = args.pathSuffix ?? ""
  const requestPath = pathSuffix ? `${args.previewManager.buildProxyBasePath(token)}/${pathSuffix.replace(/^\/+/, "")}` : args.previewManager.buildProxyBasePath(token)
  const targetUrl = args.previewManager.buildTargetUrl(token, requestPath, search)
  if (!targetUrl) {
    args.reply.code(404).send({ error: "Preview not found" })
    return
  }

  args.logger.debug({ previewToken: token, targetUrl: targetUrl.toString() }, "Proxying request to preview")
  await proxyPreviewTargetRequest({
    request: args.request,
    reply: args.reply,
    logger: args.logger,
    targetUrl: targetUrl.toString(),
    targetOrigin: targetUrl.origin,
    publicBase: args.previewManager.buildProxyBasePath(token),
    logContext: { previewToken: token },
    errorMessage: "Preview proxy failed",
    rewriteHeaders: (headers) => rewritePreviewResponseHeaders(headers, token, targetUrl.origin),
  })
}

export async function proxyPreviewAssetRequest(args: {
  request: FastifyRequest
  reply: FastifyReply
  previewManager: PreviewManager
  logger: Logger
  token: string
}) {
  const rawUrl = args.request.raw.url ?? args.request.url ?? ""
  const queryIndex = rawUrl.indexOf("?")
  const search = queryIndex >= 0 ? rawUrl.slice(queryIndex) : ""
  const pathname = rawUrl.split("?")[0] ?? "/"
  const targetUrl = args.previewManager.buildTargetUrl(args.token, pathname, search)
  if (!targetUrl) {
    args.reply.code(404).send({ error: "Preview not found" })
    return
  }

  args.logger.debug({ previewToken: args.token, targetUrl: targetUrl.toString() }, "Proxying preview fallback asset")
  await proxyPreviewTargetRequest({
    request: args.request,
    reply: args.reply,
    logger: args.logger,
    targetUrl: targetUrl.toString(),
    targetOrigin: targetUrl.origin,
    publicBase: args.previewManager.buildProxyBasePath(args.token),
    logContext: { previewToken: args.token, previewFallback: true },
    errorMessage: "Preview proxy failed",
    rewriteHeaders: (headers) => rewritePreviewResponseHeaders(headers, args.token, targetUrl.origin),
  })
}

async function proxyPreviewTargetRequest(args: {
  request: FastifyRequest
  reply: FastifyReply
  logger: Logger
  targetUrl: string
  targetOrigin: string
  publicBase: string
  logContext: Record<string, unknown>
  errorMessage: string
  rewriteHeaders: (headers: Record<string, string | string[] | undefined>) => Record<string, string | string[] | undefined>
}) {
  try {
    const response = await fetch(args.targetUrl, {
      method: args.request.method,
      headers: buildFetchProxyHeaders(args.request.headers, args.targetOrigin),
      body: shouldForwardRequestBody(args.request.method) ? (args.request.raw as any) : undefined,
      duplex: shouldForwardRequestBody(args.request.method) ? "half" : undefined,
      redirect: "manual",
    } as any)

    const headers = args.rewriteHeaders(headersToRecord(response.headers))
    const contentType = getHeaderValue(headers, "content-type") ?? response.headers.get("content-type") ?? ""
    delete headers["content-length"]
    delete headers["content-encoding"]

    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined) args.reply.header(key, value)
    }
    args.reply.code(response.status)

    if (!response.body || args.request.method === "HEAD") {
      args.reply.send()
      return
    }

    if (isHtmlContentType(contentType) || isCssContentType(contentType)) {
      const text = await response.text()
      args.reply.send(rewritePreviewBodyUrls(text, args.publicBase, isCssContentType(contentType) ? "css" : "html"))
      return
    }

    args.reply.send(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    args.logger.error({ ...args.logContext, err: error, targetUrl: args.targetUrl }, args.errorMessage)
    if (!args.reply.sent) {
      args.reply.code(502).send({ error: args.errorMessage })
    }
  }
}

export function parsePreviewUpgradePath(rawUrl: string): { token: string; pathname: string; search: string } | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl, "http://localhost")
  } catch {
    return null
  }

  const match = parsed.pathname.match(/^\/previews\/([^/]+)(?:\/.*)?$/)
  if (!match) {
    return null
  }

  try {
    return {
      token: decodeURIComponent(match[1] ?? ""),
      pathname: parsed.pathname,
      search: parsed.search,
    }
  } catch {
    return null
  }
}

async function proxyPreviewWebSocketUpgrade(args: {
  request: import("http").IncomingMessage
  socket: Socket
  head: Buffer
  token: string
  incomingPath: string
  search: string
  previewManager: PreviewManager
  authManager: AuthManager
  logger: Logger
}) {
  const { request, socket, head, token, incomingPath, search, previewManager, authManager, logger } = args

  if (!isWebSocketUpgradeRequest(request)) {
    rejectUpgrade(socket, 400, "Bad Request")
    return
  }

  const session = authManager.getSessionFromHeaders(request.headers)
  if (!session) {
    rejectUpgrade(socket, 401, "Unauthorized")
    return
  }

  const targetUrl = previewManager.buildTargetUrl(token, incomingPath, search)
  if (!targetUrl) {
    rejectUpgrade(socket, 404, "Not Found")
    return
  }

  logger.debug({ previewToken: token, targetUrl: targetUrl.toString() }, "Proxying websocket to preview")
  proxyTargetWebSocketUpgrade({
    request,
    socket,
    head,
    targetUrl,
    logger,
    logContext: { previewToken: token },
    proxyLabel: "preview",
    stripCookies: true,
  })
}

function rewritePreviewResponseHeaders(
  headers: Record<string, string | string[] | undefined>,
  token: string,
  targetOrigin: string,
) {
  const next = { ...headers }
  delete next["x-frame-options"]
  delete next["content-security-policy"]
  delete next["content-security-policy-report-only"]
  delete next["set-cookie"]
  delete next["set-cookie2"]

  const locationHeader = next.location
  const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader
  if (!location) {
    return next
  }

  const publicBase = `/previews/${encodeURIComponent(token)}`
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
    // Relative redirects should continue to resolve against the current preview path.
  }

  return next
}
