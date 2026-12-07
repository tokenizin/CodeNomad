import { getTokidappDb } from "./db"

export async function findDeploymentsBySession(sessionId: string) {
  const db = getTokidappDb()
  return db.selectFrom('TokiDAPPDeployment')
    .where('sessionId', '=', sessionId)
    .orderBy('startedAt', 'desc')
    .selectAll()
    .execute()
}

export async function createDeployment(data: {
  id: string
  sessionId: string
  userId: string
  status?: string
  commitHash?: string
  commitMsg?: string
  branch?: string
}): Promise<void> {
  const db = getTokidappDb()
  await db.insertInto('TokiDAPPDeployment')
    .values({
      id: data.id,
      sessionId: data.sessionId,
      userId: data.userId,
      status: data.status ?? 'PENDING',
      commitHash: data.commitHash ?? null,
      commitMsg: data.commitMsg ?? null,
      branch: data.branch ?? null,
      startedAt: new Date(),
    })
    .execute()
}

// ─── Workflows ───────────────────────────────────────────────

export async function findWorkflows() {
  const db = getTokidappDb()
  return db.selectFrom('TokiDAPPWorkflowDefinition')
    .selectAll()
    .orderBy('createdAt', 'desc')
    .execute()
}

export async function findWorkflowBySlug(slug: string) {
  const db = getTokidappDb()
  return db.selectFrom('TokiDAPPWorkflowDefinition')
    .where('slug', '=', slug)
    .selectAll()
    .executeTakeFirst()
}

export async function createWorkflow(data: {
  id: string
  slug: string
  name: string
  defaultModeId?: string
  toolExecutionMode?: string
  summaryForPrompt?: string
  isActive?: boolean
}): Promise<void> {
  const db = getTokidappDb()
  await db.insertInto('TokiDAPPWorkflowDefinition')
    .values({
      id: data.id,
      slug: data.slug,
      name: data.name,
      defaultModeId: data.defaultModeId ?? 'default',
      toolExecutionMode: data.toolExecutionMode ?? 'auto',
      summaryForPrompt: data.summaryForPrompt ?? null,
      isActive: data.isActive ?? true,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .execute()
}

// ─── File Artifacts ──────────────────────────────────────────

export async function findFileArtifactsBySession(sessionId: string) {
  const db = getTokidappDb()
  return db.selectFrom('TokiDAPPFileArtifact')
    .where('sessionId', '=', sessionId)
    .orderBy('createdAt', 'desc')
    .selectAll()
    .execute()
}

export async function createFileArtifact(data: {
  id: string
  sessionId: string
  fileName?: string
  fileType?: string
  fileSize?: number
  blobUrl?: string
  extractedText?: string
}): Promise<void> {
  const db = getTokidappDb()
  await db.insertInto('TokiDAPPFileArtifact')
    .values({
      id: data.id,
      sessionId: data.sessionId,
      fileName: data.fileName ?? null,
      fileType: data.fileType ?? null,
      fileSize: data.fileSize ?? null,
      blobUrl: data.blobUrl ?? null,
      extractedText: data.extractedText ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .execute()
}

// ─── Workflow Sessions ───────────────────────────────────────

export async function findWorkflowSessionsBySession(sessionId: string) {
  const db = getTokidappDb()
  return db.selectFrom('TokiDAPPWorkflowSession')
    .where('sessionId', '=', sessionId)
    .orderBy('createdAt', 'desc')
    .selectAll()
    .execute()
}

export async function createWorkflowSession(data: {
  id: string
  sessionId: string
  workflowDefinitionId?: string
  status?: string
}): Promise<void> {
  const db = getTokidappDb()
  await db.insertInto('TokiDAPPWorkflowSession')
    .values({
      id: data.id,
      sessionId: data.sessionId,
      workflowDefinitionId: data.workflowDefinitionId ?? null,
      status: data.status ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .execute()
}
