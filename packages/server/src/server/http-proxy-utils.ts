import type { FastifyRequest } from "fastify"
import type { Headers } from "undici"
import type { Socket } from "net"

export function isApiRequest(rawUrl: string | null | undefined) {
  if (!rawUrl) return false
  const pathname = rawUrl.split("?")[0] ?? ""
  return pathname === "/api" || pathname.startsWith("/api/")
}

/** Missing UI bundles must 404 — serving index.html for .js/.css breaks module MIME checks. */
export function isStaticAssetRequest(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false
  const pathname = rawUrl.split("?")[0] ?? ""
  return /\.(?:js|mjs|cjs|css|map|wasm|woff2?|ttf|eot|svg|png|jpe?g|webp|ico|json|txt|html|worker\.js)$/i.test(pathname)
}

export function buildProxyHeaders(headers: FastifyRequest["headers"]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (!value || key.toLowerCase() === "host") continue
    result[key] = Array.isArray(value) ? value.join(",") : value
  }
  return result
}

export function buildFetchProxyHeaders(headers: FastifyRequest["headers"], targetOrigin: string): Record<string, string> {
  const sanitized = sanitizeSideCarProxyRequestHeaders(
    headers as Record<string, string | string[] | undefined>,
    targetOrigin,
  )
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(sanitized)) {
    if (!value) continue
    if (key.toLowerCase() === "cookie") continue
    result[key] = Array.isArray(value) ? value.join(",") : value
  }
  return result
}

export function headersToRecord(headers: Headers): Record<string, string | string[] | undefined> {
  const result: Record<string, string> = {}
  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value
  })
  return result
}

export function getHeaderValue(headers: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const value = headers[key.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

export function shouldForwardRequestBody(method: string): boolean {
  const normalized = method.toUpperCase()
  return normalized !== "GET" && normalized !== "HEAD"
}

export function isHtmlContentType(contentType: string): boolean {
  const normalized = contentType.toLowerCase()
  return normalized.includes("text/html") || normalized.includes("application/xhtml+xml")
}

export function isCssContentType(contentType: string): boolean {
  return contentType.toLowerCase().includes("text/css")
}

export function rewritePreviewBodyUrls(body: string, publicBase: string, kind: "html" | "css"): string {
  if (kind === "css") {
    return rewriteCssPreviewUrls(body, publicBase)
  }

  return rewriteCssPreviewUrls(
    body
      .replace(/\b(src|href|action|poster|data)=(["'])\/(?!\/)([^"']*)\2/gi, (_match, attr: string, quote: string, pathValue: string) => {
        return `${attr}=${quote}${publicBase}/${pathValue}${quote}`
      })
      .replace(/\bsrcset=(["'])([^"']*)\1/gi, (_match, quote: string, value: string) => {
        return `srcset=${quote}${rewriteSrcsetPreviewUrls(value, publicBase)}${quote}`
      }),
    publicBase,
  )
}

function rewriteCssPreviewUrls(body: string, publicBase: string): string {
  return body.replace(/url\((\s*)(["']?)\/(?!\/)([^"')]+)\2(\s*)\)/gi, (_match, before: string, quote: string, pathValue: string, after: string) => {
    return `url(${before}${quote}${publicBase}/${pathValue}${quote}${after})`
  })
}

function rewriteSrcsetPreviewUrls(value: string, publicBase: string): string {
  return value
    .split(",")
    .map((entry) => {
      const trimmed = entry.trimStart()
      if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return entry
      const leading = entry.slice(0, entry.length - trimmed.length)
      return `${leading}${publicBase}${trimmed}`
    })
    .join(",")
}

export function isWebSocketUpgradeRequest(request: import("http").IncomingMessage): boolean {
  const upgrade = request.headers.upgrade
  if (typeof upgrade !== "string" || upgrade.toLowerCase() !== "websocket") {
    return false
  }
  const connection = request.headers.connection
  const connectionValue = Array.isArray(connection) ? connection.join(",") : connection ?? ""
  return connectionValue.toLowerCase().split(",").map((part) => part.trim()).includes("upgrade")
}

export function rejectUpgrade(socket: Socket, statusCode: number, statusText: string) {
  if (socket.destroyed) {
    return
  }
  socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

export function sanitizeSideCarProxyRequestHeaders(
  headers: Record<string, string | string[] | undefined>,
  targetOrigin: string,
): Record<string, string | string[] | undefined> {
  const blockedHeaders = getBlockedSideCarRequestHeaders()
  const next: Record<string, string | string[] | undefined> = {}

  for (const [key, value] of Object.entries(headers)) {
    if (!value) continue
    if (blockedHeaders.has(key.toLowerCase())) continue
    next[key] = value
  }

  next.origin = targetOrigin
  return next
}

export function getBlockedSideCarRequestHeaders(): Set<string> {
  return new Set([
    "host",
    "authorization",
    "proxy-authorization",
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-port",
    "x-forwarded-proto",
  ])
}
