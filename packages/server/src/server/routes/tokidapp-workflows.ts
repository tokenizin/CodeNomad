import { STARGUARD_BASE } from "./tokidapp-shared"

// Cache for workflow definitions fetched from StarGuard
let workflowDefinitionsCache: any = null
let workflowCacheTime = 0
const WORKFLOW_CACHE_TTL = 300_000 // 5 minutes

// ── Workflow Definitions (fetched from StarGuard) ──────────────

async function fetchWorkflowDefinitions(): Promise<any[]> {
  try {
    const res = await fetch(`${STARGUARD_BASE}/api/tokidapp/workflows`, {
      headers: { "Accept": "application/json" },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return []
    const data: any = await res.json()
    return data.workflows || []
  } catch {
    return []
  }
}

export async function getWorkflowDefinitions(): Promise<any[]> {
  const now = Date.now()
  if (!workflowDefinitionsCache || now - workflowCacheTime > WORKFLOW_CACHE_TTL) {
    workflowDefinitionsCache = await fetchWorkflowDefinitions()
    workflowCacheTime = now
  }
  return workflowDefinitionsCache
}
