import { WIKI_ENTITIES, WIKI_ROOT, probeObsidianMcpAccess, resolveDocumentsVaultRoot, resolveWikiRoot } from "./codebase-wiki.js"
import * as fs from "fs"
import { lintWiki } from "./codebase-wiki-lint.js"
import * as path from "path"

/**
 * Build the Obsidian vault + WikiLint Health block for voice session context.
 * Injected into enrichedInstructions so the voice agent knows which vault is
 * active and the current wiki health score without a tool call.
 */
export async function buildVaultSessionContext(): Promise<string> {
  const wikiRoot = resolveWikiRoot()
  const docsVault = resolveDocumentsVaultRoot()
  const wikiAccessible = fs.existsSync(wikiRoot)
  const entityCount = wikiAccessible && fs.existsSync(path.join(wikiRoot, "entities"))
    ? fs.readdirSync(path.join(wikiRoot, "entities")).filter((f) => f.endsWith(".md")).length
    : 0

  const mcp = await probeObsidianMcpAccess()

  let healthLine = "WikiLint Health: unavailable"
  let healthDetails: string[] = []
  try {
    const raw = await getWikiHealth()
    const health = JSON.parse(raw) as {
      healthScore?: number
      summary?: string
      totalEntities?: number
      orphanCount?: number
      brokenLinkCount?: number
      staleCount?: number
      lastUpdate?: string
      topIssues?: string[]
      error?: string
    }
    if (health.error) {
      healthLine = `WikiLint Health: error — ${health.error}`
    } else {
      healthLine = `WikiLint Health: ${health.summary || `${health.healthScore}/100`}`
      healthDetails = [
        `- Entities: ${health.totalEntities ?? entityCount} | Orphans: ${health.orphanCount ?? 0} | Broken links: ${health.brokenLinkCount ?? 0} | Stale: ${health.staleCount ?? 0}`,
        `- Last entity update: ${health.lastUpdate || "unknown"}`,
      ]
      if (health.topIssues?.length) {
        healthDetails.push(`- Top issues: ${health.topIssues.slice(0, 3).join("; ")}`)
      }
    }
  } catch (err) {
    healthLine = `WikiLint Health: failed — ${(err as Error).message}`
  }

  const lines = [
    "## Obsidian Vault Context",
    `- Architecture vault: \`${wikiRoot}\` (accessible: ${wikiAccessible ? "yes" : "no"}, ${entityCount} entities)`,
    `- Obsidian MCP: \`${mcp.baseUrl}\` (online: ${mcp.online ? "yes" : "no"}${mcp.error ? `, ${mcp.error}` : ""})`,
  ]
  if (docsVault) {
    lines.push(`- Documents vault (secondary search): \`${docsVault}\` (accessible: yes)`)
  } else {
    lines.push("- Documents vault (secondary search): not configured")
  }
  lines.push("")
  lines.push(`## ${healthLine}`)
  lines.push(...healthDetails)
  lines.push("- Prefer `read_wiki_page` / `search_wiki` / `wiki_health` for architecture facts; use `search_obsidian_vault` / `read_obsidian_note` when MCP is online.")

  return lines.join("\n")
}

// ── Wiki Health Dashboard ─────────────────────────────────────

interface WikiHealthDashboard {
  totalEntities: number
  orphanCount: number
  brokenLinkCount: number
  staleCount: number
  lastUpdate: string
  healthScore: number
  topIssues: string[]
  summary: string
}

/** Return a health dashboard for the architecture wiki.
 *  Reuses lintWiki() internally and computes a 0-100 health score. */
export async function getWikiHealth(): Promise<string> {
  try {
    const raw = await lintWiki()
    const parsed = JSON.parse(raw)
    if (parsed.error) return raw

    const entityDir = WIKI_ENTITIES
    let totalEntities = 0
    let lastUpdate = "unknown"

    if (fs.existsSync(entityDir)) {
      const files = fs.readdirSync(entityDir).filter(f => f.endsWith(".md"))
      totalEntities = files.length

      let latest = 0
      for (const file of files) {
        try {
          const stat = fs.statSync(path.join(entityDir, file))
          if (stat.mtimeMs > latest) {
            latest = stat.mtimeMs
            lastUpdate = stat.mtime.toISOString().split("T")[0]
          }
        } catch { /* skip */ }
      }
    }

    const orphanCount: number = parsed.orphanPages?.length ?? 0
    const brokenLinkCount: number = parsed.brokenLinks?.length ?? 0
    const staleCount: number = parsed.stalePages?.length ?? 0

    const orphanPenalty = Math.min(orphanCount, 30)
    const brokenPenalty = Math.min(brokenLinkCount * 2, 40)
    const stalePenalty = Math.min(staleCount, 20)
    const healthScore = Math.max(0, 100 - orphanPenalty - brokenPenalty - stalePenalty)

    const topIssues: string[] = []
    if (parsed.orphanPages?.length) topIssues.push(`${orphanCount} orphan page(s): ${parsed.orphanPages.slice(0, 3).join(", ")}${orphanCount > 3 ? "..." : ""}`)
    if (parsed.brokenLinks?.length) topIssues.push(`${brokenLinkCount} broken link(s): ${parsed.brokenLinks.slice(0, 3).map((l: { from: string; link: string }) => `${l.link} (from ${l.from})`).join(", ")}${brokenLinkCount > 3 ? "..." : ""}`)
    if (parsed.stalePages?.length) topIssues.push(`${staleCount} stale page(s): ${parsed.stalePages.slice(0, 3).map((p: { page: string; lastModified: string }) => `${p.page} (${p.lastModified})`).join(", ")}${staleCount > 3 ? "..." : ""}`)

    const dashboard: WikiHealthDashboard = {
      totalEntities,
      orphanCount,
      brokenLinkCount,
      staleCount,
      lastUpdate,
      healthScore,
      topIssues,
      summary: healthScore >= 90
        ? `Healthy (${healthScore}/100) — ${totalEntities} entities, ${parsed.summary}`
        : healthScore >= 70
          ? `Needs attention (${healthScore}/100) — ${parsed.summary}`
          : `Poor health (${healthScore}/100) — ${parsed.summary}`,
    }

    return JSON.stringify(dashboard)
  } catch (err) {
    return JSON.stringify({ error: `Health check failed: ${(err as Error).message}` })
  }
}

/** Compute Levenshtein distance between two strings. */
function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0) as number[])
  for (let i = 0; i <= m; i++) dp[i][0] = i
  for (let j = 0; j <= n; j++) dp[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1])
    }
  }
  return dp[m][n]
}

/** Analyze broken wikilinks and suggest likely fixes via fuzzy name matching. */
export async function suggestRepairLinks(): Promise<string> {
  try {
    const raw = await lintWiki()
    const parsed = JSON.parse(raw)
    if (parsed.error) return raw

    const brokenLinks: Array<{ from: string; link: string }> = parsed.brokenLinks ?? []
    if (brokenLinks.length === 0) {
      return JSON.stringify({ suggestions: [], summary: "No broken links found." })
    }

    // Collect existing entity names for fuzzy matching
    const entityDir = WIKI_ENTITIES
    const existingNames: string[] = []
    if (fs.existsSync(entityDir)) {
      existingNames.push(
        ...fs.readdirSync(entityDir)
          .filter(f => f.endsWith(".md"))
          .map(f => f.replace(/\.md$/, "")),
      )
    }

    const suggestions: Array<{ broken: string; from: string; suggestion: string; confidence: "high" | "medium" }> = []

    for (const { from, link } of brokenLinks) {
      let bestMatch = ""
      let bestDistance = Infinity

      for (const name of existingNames) {
        const dist = levenshtein(link.toLowerCase(), name.toLowerCase())
        if (dist < bestDistance) {
          bestDistance = dist
          bestMatch = name
        }
      }

      if (bestDistance <= 3) {
        suggestions.push({
          broken: link,
          from,
          suggestion: bestMatch,
          confidence: bestDistance <= 1 ? "high" : "medium",
        })
      }
    }

    return JSON.stringify({
      suggestions,
      summary: suggestions.length > 0
        ? `Found ${suggestions.length} likely fix(es) for ${brokenLinks.length} broken link(s).`
        : `No close matches found for ${brokenLinks.length} broken link(s). Manual review needed.`,
    })
  } catch (err) {
    return JSON.stringify({ error: `Repair suggestions failed: ${(err as Error).message}` })
  }
}

/** Check if a specific wiki page is stale (older than N days, default 90). */
export async function isStale(pageName: string, days: number = 90): Promise<string> {
  try {
    // Try entities dir first, then wiki root
    let filePath = path.join(WIKI_ENTITIES, `${pageName}.md`)
    if (!fs.existsSync(filePath)) {
      filePath = path.join(WIKI_ROOT, `${pageName}.md`)
    }
    if (!fs.existsSync(filePath)) {
      return JSON.stringify({ page: pageName, error: "Page not found." })
    }

    const stat = fs.statSync(filePath)
    const lastModified = stat.mtime.toISOString().split("T")[0]
    const ageDays = Math.floor((Date.now() - stat.mtimeMs) / 86_400_000)
    const isStaleResult = ageDays > days

    return JSON.stringify({
      page: pageName,
      lastModified,
      isStale: isStaleResult,
      ageDays,
      message: isStaleResult
        ? `${pageName} was last modified ${ageDays} days ago (${lastModified}) — may be outdated.`
        : `${pageName} is current (${ageDays} days old, modified ${lastModified}).`,
    })
  } catch (err) {
    return JSON.stringify({ page: pageName, error: `Staleness check failed: ${(err as Error).message}` })
  }
}
