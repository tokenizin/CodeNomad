import type { Deps } from "./local-engine-types.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { activeRuns } from "./local-engine-process.js"
import { isOwnerIdentity } from "../../auth/owner-allowlist.js"
import { persistSyncedModelsToConfig } from "../../model-sync/service.js"
import { redactErrorBody, redactProvidersResponse } from "./local-engine-redaction.js"
import { safeKey } from "../../local-engine/store.js"
import { str } from "./local-engine-config.js"

/** Providers (secret-redacted) and persist-and-reload routes; shares only `deps` and the 400/404 helper. */
export function registerLocalEngineProviderRoutes(
  app: FastifyInstance,
  deps: Deps,
  bad: (reply: FastifyReply, error: string, code?: number) => { error: string },
) {
  // ─────────────────────────────────────────────────────────────────────────
  // SCR-2026-12-05-001 — T5: redacting wrapper for engine `/config/providers`.
  //
  // The UI `fetchProviders` path is repointed to this route so the live
  // `opencode` API key (`oc_sk_…`) never reaches the browser for non-owner
  // callers. The route fetches the engine response server-side (same
  // 127.0.0.1:port the instance proxy uses), verifies the caller's JWT, and
  // redacts secret fields via `isOwnerIdentity` + `redactProvidersResponse`.
  // The raw engine route remains owner-only (TECH_NOTES §2 Q3, R2).
  // ─────────────────────────────────────────────────────────────────────────
  const LOCAL_ENGINE_HOST = "127.0.0.1"

  async function callerIsOwner(request: FastifyRequest): Promise<boolean> {
    const handler = deps.starGuardJwtHandler
    if (!handler) {
      // No auth secret configured → legacy single-owner: any caller is an owner.
      return isOwnerIdentity({ email: undefined })
    }
    const authHeader = (request.headers.authorization ?? "") as string
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : ""
    if (!token) return false
    const payload = await handler.verify(token)
    return isOwnerIdentity(payload)
  }

  app.get("/api/local-engine/providers", async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>
    const workspaceId = str(query.workspaceId) ?? str(query.instanceId)
    if (!workspaceId || !safeKey(workspaceId)) return bad(reply, "workspaceId (or instanceId) is required")
    const workspace = deps.workspaceManager.get(workspaceId)
    if (!workspace) return bad(reply, "Workspace not found", 404)
    if (workspace.status === "error") return bad(reply, "Workspace instance failed", 503)
    const port = deps.workspaceManager.getInstancePort(workspaceId)
    if (!port) return bad(reply, "Workspace instance is not ready", 502)

    const authHeader = deps.workspaceManager.getInstanceAuthorizationHeader(workspaceId)
    const headers: Record<string, string> = authHeader ? { Authorization: authHeader } : {}
    const directory = workspace.path
    const url = `http://${LOCAL_ENGINE_HOST}:${port}/config/providers?directory=${encodeURIComponent(directory)}`

    const owner = await callerIsOwner(request)
    let engineResponse: globalThis.Response
    try {
      engineResponse = await fetch(url, { headers })
    } catch (error) {
      app.log?.warn?.({ workspaceId, err: error }, "local-engine providers: engine fetch failed")
      return bad(reply, "Failed to fetch providers from engine", 502)
    }
    if (!engineResponse.ok) {
      const errorBody = await engineResponse.text().catch(() => "")
      app.log?.warn?.({ workspaceId, status: engineResponse.status }, "local-engine providers: engine returned non-OK")
      return reply.status(engineResponse.status).send(redactErrorBody({ error: errorBody || "Engine error" }, owner))
    }
    try {
      const payload = (await engineResponse.json()) as { providers?: unknown[]; default?: Record<string, string> }
      return reply.send(redactProvidersResponse(payload, owner))
    } catch (error) {
      app.log?.warn?.({ workspaceId, err: error }, "local-engine providers: engine returned invalid JSON")
      return bad(reply, "Engine returned invalid providers payload", 502)
    }
  })

  // ─────────────────────────────────────────────────────────────────────────
  // SCR-2026-12-05-001 — T4: persist synced models to opencode.json then reload
  // the engine config by restarting the workspace(s). Registered on the
  // local-engine registrar so the R4 safety check can read `activeRuns`
  // directly; the static path is matched before the model-sync wildcard route
  // (find-my-way: static > wildcard). Persist-without-reload stays as the
  // server-internal `POST /api/model-sync/persist` test seam — not a UI action.
  // ─────────────────────────────────────────────────────────────────────────
  app.post("/api/model-sync/persist-and-reload", async (request, reply) => {
    // R4: refuse when any agent run is in flight — a restart drops those
    // sessions. Surface the constraint so the UI can tell the user to wait.
    if (activeRuns.size > 0) {
      reply.code(409)
      return {
        error: "Cannot reload engine while agent runs are active",
        activeRuns: activeRuns.size,
        activeSessionKeys: Array.from(activeRuns.keys()),
        hint: "Stop the active runs and try again.",
      }
    }

    let persistResult: ReturnType<typeof persistSyncedModelsToConfig>
    try {
      persistResult = persistSyncedModelsToConfig()
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      app.log?.warn?.({ err: error }, "model-sync persist-and-reload: persist failed")
      return bad(reply, message, 500)
    }

    const body = (request.body ?? {}) as Record<string, unknown>
    const requestedWorkspaceId = typeof body.workspaceId === "string" ? body.workspaceId : undefined

    const readyWorkspaces = deps.workspaceManager.list().filter(
      (workspace) => workspace.status === "ready" && workspace.pid != null,
    )
    const targets = requestedWorkspaceId
      ? readyWorkspaces.filter((workspace) => workspace.id === requestedWorkspaceId)
      : readyWorkspaces

    if (requestedWorkspaceId && targets.length === 0) {
      return reply.send({
        success: true,
        persisted: persistResult,
        restarted: [],
        warning: `Workspace ${requestedWorkspaceId} is not ready; config will apply on next workspace start.`,
      })
    }

    const restarted: Array<{ id: string; ok: boolean; error?: string }> = []
    for (const workspace of targets) {
      try {
        await deps.workspaceManager.restart(workspace.id)
        restarted.push({ id: workspace.id, ok: true })
      } catch (error) {
        restarted.push({
          id: workspace.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
        app.log?.error?.({ workspaceId: workspace.id, err: error }, "model-sync persist-and-reload: restart failed")
      }
    }

    return reply.send({ success: true, persisted: persistResult, restarted })
  })
}
