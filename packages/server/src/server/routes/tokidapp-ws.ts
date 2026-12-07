import type { FastifyInstance } from "fastify"
import type { StarGuardJwtHandler } from "../../auth/starguard-jwt"
import { attachTokidappSocket } from "./tokidapp-socket"
import { tokidappWss } from "./tokidapp-shared"

export function registerTokidappWebSocket(
  app: FastifyInstance,
  starGuardJwtHandler?: StarGuardJwtHandler,
) {
  app.server.on("upgrade", (request, socket, head) => {
    const rawUrl = request.url ?? "/"
    let parsed: URL
    try {
      parsed = new URL(rawUrl, "http://localhost")
    } catch {
      return
    }

    if (!parsed.pathname.startsWith("/api/tokidapp/ws")) return

    const token = parsed.searchParams.get("token") || ""
    if (!token) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n")
      socket.destroy()
      return
    }

    const proceed = (userId: string) => {
      tokidappWss.handleUpgrade(request, socket, head, (ws) => {
        attachTokidappSocket(ws, userId)
      })
    }

    // Prefer StarGuard JWT (chat/portal). Legacy bare userId still accepted
    // so older clients and loopback probes keep working.
    const looksLikeJwt = token.length > 50 && token.split(".").length === 3
    if (starGuardJwtHandler?.isEnabled() && looksLikeJwt) {
      starGuardJwtHandler.verify(token).then((payload) => {
        if (!payload?.userId) {
          console.log("[tokidapp-ws] JWT verification failed — 401")
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n")
          socket.destroy()
          return
        }
        console.log("[tokidapp-ws] JWT verified OK, userId:", payload.userId)
        proceed(payload.userId)
      }).catch((err) => {
        console.log("[tokidapp-ws] JWT verification error:", err?.message || err)
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n")
        socket.destroy()
      })
      return
    }

    proceed(token)
  })
}
