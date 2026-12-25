import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { Logger } from "../logger.js"
import { ModelThrottle } from "../model-throttle.js"
import { WorkspaceManager } from "../workspaces/manager.js"
import { instanceProxyAllowsBody, resolveInstanceProxyBody, resolveInstanceProxyForwardContentType } from "./instance-proxy-body.js"
import { isModelRequest, proxyModelRequest } from "./model-throttle-proxy.js"

interface InstanceProxyDeps {
  workspaceManager: WorkspaceManager
  logger: Logger
  modelThrottle: ModelThrottle
}

export function registerInstanceProxyRoutes(app: FastifyInstance, deps: InstanceProxyDeps) {
  app.register(async (instance) => {
    instance.removeAllContentTypeParsers()
    // Buffer the payload so reply-from gets bytes, not a stream that may arrive empty.
    instance.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body)
    })

    const proxyBaseHandler = async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) => {
      await proxyWorkspaceRequest({
        request,
        reply,
        workspaceManager: deps.workspaceManager,
         pathSuffix: "",
         logger: deps.logger,
         modelThrottle: deps.modelThrottle,
      })
    }

    const proxyWildcardHandler = async (
      request: FastifyRequest<{ Params: { id: string; "*": string } }>,
      reply: FastifyReply,
    ) => {
      await proxyWorkspaceRequest({
        request,
        reply,
        workspaceManager: deps.workspaceManager,
         pathSuffix: request.params["*"] ?? "",
         logger: deps.logger,
         modelThrottle: deps.modelThrottle,
      })
    }

    instance.all("/workspaces/:id/instance", proxyBaseHandler)
    instance.all("/workspaces/:id/instance/*", proxyWildcardHandler)
  })
}

const INSTANCE_PROXY_HOST = "127.0.0.1"

async function proxyWorkspaceRequest(args: {
  request: FastifyRequest
  reply: FastifyReply
  workspaceManager: WorkspaceManager
  logger: Logger
  pathSuffix?: string
  modelThrottle: ModelThrottle
}) {
  const { request, reply, workspaceManager, logger } = args
  const workspaceId = (request.params as { id: string }).id
  const workspace = workspaceManager.get(workspaceId)

  const bodyToJson = (body: unknown): unknown => {
    if (body == null) return null

    const anyBody = body as any
    if (anyBody && typeof anyBody.pipe === "function") {
      // Don't consume streams (would break proxying).
      // Best-effort: if the stream already has buffered chunks, parse those.
      try {
        const buffered = anyBody?._readableState?.buffer
        if (Array.isArray(buffered) && buffered.length > 0) {
          const chunks: Buffer[] = []
          for (const entry of buffered) {
            if (!entry) continue
            if (Buffer.isBuffer(entry)) {
              chunks.push(entry)
              continue
            }
            const data = (entry as any).data
            if (Buffer.isBuffer(data)) {
              chunks.push(data)
            }
          }

          if (chunks.length > 0) {
            const text = Buffer.concat(chunks).toString("utf-8")
            try {
              return JSON.parse(text)
            } catch {
              return { __raw: text }
            }
          }
        }
      } catch {
        // fall through
      }

      return { __stream: true }
    }

    const maybeParse = (input: string): unknown => {
      try {
        return JSON.parse(input)
      } catch {
        return { __raw: input }
      }
    }

    if (Buffer.isBuffer(body)) {
      return maybeParse(body.toString("utf-8"))
    }

    if (typeof body === "string") {
      return maybeParse(body)
    }

    if (typeof body === "object") {
      return body
    }

    return body
  }

  if (!workspace) {
    reply.code(404).send({ error: "Workspace not found" })
    return
  }

  if (workspace.status === "error") {
    reply.code(503).send({ error: "Workspace instance failed", status: "error", recoverable: true })
    return
  }

  const port = workspaceManager.getInstancePort(workspaceId)
  if (!port) {
    reply.code(502).send({ error: "Workspace instance is not ready" })
    return
  }

  const normalizedSuffix = normalizeInstanceSuffix(args.pathSuffix)
  const queryIndex = (request.raw.url ?? "").indexOf("?")
  const search = queryIndex >= 0 ? (request.raw.url ?? "").slice(queryIndex) : ""
  const targetUrl = `http://${INSTANCE_PROXY_HOST}:${port}${normalizedSuffix}${search}`
  const instanceAuthHeader = workspaceManager.getInstanceAuthorizationHeader(workspaceId)

  logger.debug({ workspaceId, method: request.method, targetUrl }, "Proxying request to instance")
  if (logger.isLevelEnabled("trace")) {
    logger.trace({ workspaceId, targetUrl, body: bodyToJson(request.body) }, "Instance proxy payload")
  }

  const allowsBody = instanceProxyAllowsBody(request.method)
  const forwardBody = allowsBody ? resolveInstanceProxyBody(request) : undefined
  const forwardContentType = resolveInstanceProxyForwardContentType(request, forwardBody)

  // OpenCode performs provider calls inside child processes. The prompt boundary
  // is therefore the only process-wide gateway available to CodeNomad; local
  // tools, DAG scheduling, approvals, and non-model routes remain untouched.
  if (isModelRequest(normalizedSuffix)) {
    try {
      await proxyModelRequest({
        request,
        reply,
        targetUrl,
        body: forwardBody,
        contentType: forwardContentType,
        authHeader: instanceAuthHeader,
        throttle: args.modelThrottle,
        logger,
      })
    } catch (error) {
      logger.error({ err: error, workspaceId, targetUrl }, "Failed to proxy throttled model request")
      if (!reply.sent) reply.code(502).send({ error: "Workspace model request failed" })
    }
    return
  }

  // Always pass an explicit body option for mutating methods.
  // Omitting `body` lets @fastify/reply-from fall back to `request.body`; with our
  // buffer parser + application/json that becomes JSON.stringify(Buffer) → OpenCode 400.
  const bodyOpts = allowsBody
    ? forwardBody !== undefined
      ? { body: forwardBody, contentType: forwardContentType }
      : { body: null as null }
    : {}

  return reply.from(targetUrl, {
    ...bodyOpts,
    rewriteRequestHeaders: (_originalRequest, headers) => {
      if (instanceAuthHeader) {
        headers.authorization = instanceAuthHeader
      }

      if (logger.isLevelEnabled("trace")) {
        const outgoing: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
          outgoing[key] = value
        }

        // Redact sensitive headers.
        for (const key of Object.keys(outgoing)) {
          const lower = key.toLowerCase()
          if (lower === "authorization" || lower === "cookie" || lower === "set-cookie") {
            outgoing[key] = "<redacted>"
          }
        }

        logger.trace(
          {
            workspaceId,
            method: request.method,
            targetUrl,
            contentType: request.headers["content-type"],
            body: bodyToJson(request.body),
            headers: outgoing,
          },
          "Proxy -> OpenCode request",
        )
      }

      return headers
    },
    onError: (proxyReply, { error }) => {
      logger.error({ err: error, workspaceId, targetUrl }, "Failed to proxy workspace request")
      if (!proxyReply.sent) {
        proxyReply.code(502).send({ error: "Workspace instance proxy failed" })
      }
    },
  })
}

function normalizeInstanceSuffix(pathSuffix: string | undefined) {
  if (!pathSuffix || pathSuffix === "/") {
    return "/"
  }
  const trimmed = pathSuffix.replace(/^\/+/, "")
  return trimmed.length === 0 ? "/" : `/${trimmed}`
}
