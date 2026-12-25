import type { AuthManager } from "../auth/manager.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import type { Logger } from "../logger.js"
import type { PreviewManager } from "../previews/manager.js"
import { buildProxyHeaders, isApiRequest, isStaticAssetRequest } from "./http-proxy-utils.js"
import fastifyStatic from "@fastify/static"
import { fetch } from "undici"
import fs from "fs"
import { parsePreviewUpgradePath, proxyPreviewAssetRequest } from "./http-proxy-preview.js"
import path from "path"
import { resolveAuthProvider, resolveStarGuardPublicUrl, tryBootstrapCloudflareAccessSession } from "../auth/auth-provider.js"
import { resolveUiSkin, uiSkinScript } from "./ui-skin.js"
import { wantsHtml } from "../auth/http-auth.js"

export function setupStaticUi(
  app: FastifyInstance,
  uiDir: string,
  authManager: AuthManager,
  previewManager: PreviewManager,
  logger: Logger,
) {
  if (!uiDir) {
    app.log.warn("UI static directory not provided; API endpoints only")
    return
  }

  if (!fs.existsSync(uiDir)) {
    app.log.warn({ uiDir }, "UI static directory missing; API endpoints only")
    return
  }

  app.addHook("preHandler", (request, reply, done) => {
    const session = authManager.getSessionFromRequest(request)
    if (session && proxyPreviewFallbackFromReferer(request, reply, previewManager, logger)) {
      return
    }
    done()
  })

  app.register(fastifyStatic, {
    root: uiDir,
    prefix: "/",
    decorateReply: false,
  })

  const indexPath = path.join(uiDir, "index.html")

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const url = request.raw.url ?? ""
    if (isApiRequest(url)) {
      reply.code(404).send({ message: "Not Found" })
      return
    }

    const session = authManager.getSessionFromRequest(request)
    if (session && proxyPreviewFallbackFromReferer(request, reply, previewManager, logger)) {
      return
    }

    if (!session && wantsHtml(request)) {
      if (tryBootstrapCloudflareAccessSession(request, reply, authManager)) {
        const bootstrapped = authManager.getSessionFromRequest(request)
        if (bootstrapped && fs.existsSync(indexPath)) {
          reply.type("text/html").send(injectUiRuntimeConfig(fs.readFileSync(indexPath, "utf-8")))
          return
        }
      }
      reply.redirect("/login")
      return
    }

    if (isStaticAssetRequest(url)) {
      reply.code(404).send({ message: "Not Found" })
      return
    }

    if (fs.existsSync(indexPath)) {
      reply.type("text/html").send(injectUiRuntimeConfig(fs.readFileSync(indexPath, "utf-8")))
    } else {
      reply.code(404).send({ message: "UI bundle missing" })
    }
  })
}

export function setupDevProxy(
  app: FastifyInstance,
  upstreamBase: string,
  authManager: AuthManager,
  previewManager: PreviewManager,
  logger: Logger,
) {
  app.log.info({ upstreamBase }, "Proxying UI requests to development server")
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const url = request.raw.url ?? ""
    if (isApiRequest(url)) {
      reply.code(404).send({ message: "Not Found" })
      return
    }

    const session = authManager.getSessionFromRequest(request)
    if (session && proxyPreviewFallbackFromReferer(request, reply, previewManager, logger)) {
      return
    }

    if (!session && wantsHtml(request)) {
      reply.redirect("/login")
      return
    }

    void proxyToDevServer(request, reply, upstreamBase)
  })
}

function proxyPreviewFallbackFromReferer(
  request: FastifyRequest,
  reply: FastifyReply,
  previewManager: PreviewManager,
  logger: Logger,
): boolean {
  const rawUrl = request.raw.url ?? request.url ?? ""
  const pathname = rawUrl.split("?")[0] ?? ""
  if (!isPreviewFallbackPath(pathname)) {
    return false
  }

  const refererHeader = request.headers.referer ?? request.headers.referrer
  const referer = Array.isArray(refererHeader) ? refererHeader[0] : refererHeader
  if (!referer) {
    return false
  }

  const parsed = parsePreviewUpgradePath(referer)
  if (!parsed) {
    return false
  }

  void proxyPreviewAssetRequest({
    request,
    reply,
    previewManager,
    logger,
    token: parsed.token,
  })
  return true
}

function isPreviewFallbackPath(pathname: string): boolean {
  if (!pathname || pathname === "/") return false
  if (pathname.startsWith("/api/") || pathname === "/api") return false
  if (pathname.startsWith("/workspaces/")) return false
  if (pathname.startsWith("/sidecars/")) return false
  if (pathname.startsWith("/previews/")) return false
  if (pathname.startsWith("/auth/") || pathname === "/login") return false
  return true
}

export async function proxyToDevServer(request: FastifyRequest, reply: FastifyReply, upstreamBase: string) {
  try {
    const targetUrl = new URL(request.raw.url ?? "/", upstreamBase)
    const response = await fetch(targetUrl, {
      method: request.method,
      headers: buildProxyHeaders(request.headers),
    })

    response.headers.forEach((value, key) => {
      reply.header(key, value)
    })

    reply.code(response.status)

    if (!response.body || request.method === "HEAD") {
      reply.send()
      return
    }

    const buffer = Buffer.from(await response.arrayBuffer())
    const contentType = response.headers.get("content-type") ?? ""
    // fetch() transparently decompresses the body; forwarding the upstream content-encoding would
    // make the browser decode the decoded bytes a second time. Recompute length against what we send.
    if (response.headers.has("content-encoding")) {
      reply.removeHeader("content-encoding")
      reply.header("content-length", buffer.byteLength.toString())
    }
    // The dev-proxy branch of `/` and the SPA fallback return before the static paths call
    // injectUiRuntimeConfig(), so inject here — the single choke point for every proxied UI HTML.
    if (response.status >= 200 && response.status < 300 && contentType.includes("text/html")) {
      const html = buffer.toString("utf-8")
      // Guard against double injection (e.g. a dev server that already serves the config script).
      if (!html.includes("__CODENOMAD_AUTH_PROVIDER__")) {
        const injected = injectUiRuntimeConfig(html)
        reply.header("content-length", Buffer.byteLength(injected).toString())
        reply.send(injected)
        return
      }
    }
    reply.send(buffer)
  } catch (error) {
    request.log.error({ err: error }, "Failed to proxy UI request to dev server")
    if (!reply.sent) {
      reply.code(502).send("UI dev server is unavailable")
    }
  }
}

export function injectUiRuntimeConfig(html: string): string {
  const script = `<script>${uiSkinScript(resolveUiSkin())}window.__CODENOMAD_AUTH_PROVIDER__=${JSON.stringify(resolveAuthProvider())};window.__STARGUARD_PUBLIC_URL__=${JSON.stringify(resolveStarGuardPublicUrl())};(function(){var p=window.__CODENOMAD_AUTH_PROVIDER__;var h=(location.hostname||"").toLowerCase();var prestix=p==="cloudflare-access"||h==="prestix.vip"||h.endsWith(".prestix.vip");document.documentElement.dataset.silo=prestix?"prestix":"tokenizin";})();</script>`
  if (html.includes("</head>")) {
    return html.replace("</head>", `${script}</head>`)
  }
  return `${script}${html}`
}
