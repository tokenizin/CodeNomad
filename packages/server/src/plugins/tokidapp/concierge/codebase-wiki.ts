import { STOP_WORDS } from "./codebase-dev-tools.js"
import { formatSearchResult, searchAvailability, searchText } from "./text-search.js"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

// ── Wiki Tools ──────────────────────────────────────────────

/** Resolve the StarWORLD monorepo root (parent of docs/starworld). */
export function resolveStarworldRepoRoot(): string {
  if (process.env.STARWORLD_REPO_ROOT?.trim()) {
    return path.resolve(process.env.STARWORLD_REPO_ROOT.trim())
  }
  if (process.env.CLI_WORKSPACE_ROOT?.trim()) {
    const ws = path.resolve(process.env.CLI_WORKSPACE_ROOT.trim())
    if (fs.existsSync(path.join(ws, "docs", "starworld"))) return ws
  }
  const cwd = process.cwd()
  if (fs.existsSync(path.join(cwd, "docs", "starworld"))) return cwd
  const parent = path.resolve(cwd, "..")
  if (fs.existsSync(path.join(parent, "docs", "starworld"))) return parent
  // Fallback: CodeNomad/ server cwd → parent is repo
  return parent
}

/**
 * Primary architecture Obsidian vault (lint / write / wiki_health).
 * Override with OBSIDIAN_VAULT_ROOT (same env as the MCP server).
 */
export function resolveWikiRoot(): string {
  if (process.env.OBSIDIAN_VAULT_ROOT?.trim()) {
    return path.resolve(process.env.OBSIDIAN_VAULT_ROOT.trim())
  }
  return path.join(resolveStarworldRepoRoot(), "docs", "starworld")
}

/** Optional secondary Documents vault for expanded search_wiki roots. */
export function resolveDocumentsVaultRoot(): string | null {
  const fromEnv = process.env.OBSIDIAN_DOCUMENTS_VAULT?.trim()
  if (fromEnv) {
    const resolved = path.resolve(fromEnv)
    return fs.existsSync(resolved) ? resolved : null
  }
  const homeDefault = path.join(os.homedir(), "Documents", "Obsidian Vault")
  return fs.existsSync(homeDefault) ? homeDefault : null
}

export function resolveObsidianMcpBaseUrl(): string {
  return (process.env.OBSIDIAN_MCP_URL || "http://127.0.0.1:5100").replace(/\/$/, "")
}

export const WIKI_ROOT = resolveWikiRoot()
export const WIKI_ENTITIES = path.join(WIKI_ROOT, "entities")

// Additional knowledge roots for expanded Realtime KB.
// Search/read flows iterate ALL roots (primary first, then fall through).
// Write/lint/health flows use ONLY WIKI_ROOT (primary vault).
export const WIKI_ROOTS = [
  WIKI_ROOT,
  path.join(resolveStarworldRepoRoot(), ".opencode", "context", "project-intelligence"),
  path.join(resolveStarworldRepoRoot(), "docs", "architecture", "ecosystem"),
  ...(resolveDocumentsVaultRoot() ? [resolveDocumentsVaultRoot()!] : []),
]

/** Read a wiki entity page by name. Returns full markdown content.
 *  Searches primary root (vault) first, then falls through to additional
 *  knowledge roots (project-intelligence, ecosystem architecture). */
export async function readWikiPage(pageName: string): Promise<string> {
  const sanitizedName = pageName.replace(/[^\w\s-]/g, "").trim()

  // Build search candidates across all roots
  const candidates: string[] = []

  for (const root of WIKI_ROOTS) {
    // Direct match
    candidates.push(path.join(root, `${sanitizedName}.md`))

    // Sub-directory match (e.g. entities/{pageName}.md in vault)
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory()) {
          candidates.push(path.join(root, entry.name, `${sanitizedName}.md`))
        }
      }
    } catch { /* skip unreadable */ }

    // Case-insensitive match in the root dir
    try {
      const files = fs.readdirSync(root)
      const match = files.find(f => f.replace(/\.md$/, "").toLowerCase() === sanitizedName.toLowerCase())
      if (match) candidates.push(path.join(root, match))
    } catch { /* skip */ }

    // Case-insensitive match in sub-directories
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        try {
          const subFiles = fs.readdirSync(path.join(root, entry.name))
          const subMatch = subFiles.find(f => f.replace(/\.md$/, "").toLowerCase() === sanitizedName.toLowerCase())
          if (subMatch) candidates.push(path.join(root, entry.name, subMatch))
        } catch { /* skip */ }
      }
    } catch { /* skip */ }
  }

  // Try all candidates (dedup by resolved path)
  const seen = new Set<string>()
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (seen.has(resolved)) continue
    seen.add(resolved)
    try {
      const content = fs.readFileSync(resolved, "utf-8")
      return `# ${sanitizedName}\n\n${content}`
    } catch { /* try next */ }
  }

  return `Wiki page "${pageName}" not found. Available pages can be found via search_wiki.`
}

/** Full-text search across all wiki knowledge roots.
 *  Returns matching pages with context, deduplicated by file basename.
 *  Primary root (vault) results appear first. */
export async function searchWiki(query: string): Promise<string> {
  if (!query?.trim()) return "Please provide a search term."

  try {
    // Same STOP_WORDS as the codebase search — without them a spoken question drags in
    // "the"/"and"/"what", which match every note and flatten the ranking.
    const result = searchText(
      query,
      {
        roots: WIKI_ROOTS,
        extensions: [".md"],
        maxFiles: 8,
        snippetsPerFile: 2,
      },
      STOP_WORDS,
    )

    if (result.terms.length === 0) return "Please provide a search term."
    if (result.hits.length === 0) {
      return formatSearchResult(result, { label: "wiki page(s)" })
    }

    const { note } = searchAvailability()
    const lines: string[] = [
      `Found ${result.totalFiles} page(s) for: ${result.terms.join(", ")} ` +
        `(vault · project-intelligence · ecosystem)` +
        (result.fullMatches > 0
          ? ` — ${result.fullMatches} match every term`
          : ` — none match every term, showing best partial matches`) +
        (result.truncated ? ` (top ${result.hits.length})` : ""),
    ]
    if (note) lines.push(`(${note})`)
    lines.push("")

    // Dedupe by page name — the same note can exist in more than one knowledge root.
    const seenNames = new Set<string>()
    for (const hit of result.hits) {
      const name = path.basename(hit.file).replace(/\.md$/, "")
      if (seenNames.has(name.toLowerCase())) continue
      seenNames.add(name.toLowerCase())

      let stableId = ""
      try {
        const head = fs.readFileSync(hit.file, "utf-8").slice(0, 2000)
        stableId = head.match(/stableId:\s*(.+)/)?.[1]?.trim() ?? ""
      } catch { /* name alone is enough */ }

      lines.push(
        `• ${name}${stableId ? ` (${stableId})` : ""} ` +
          `[${hit.termsMatched}/${result.terms.length} terms · ${hit.hits} hit${hit.hits === 1 ? "" : "s"}]`,
      )
      // The matching lines — not the file header, which for a wiki note is frontmatter.
      for (const s of hit.snippets) lines.push(`    ${s.line}: ${s.text}`)
    }

    lines.push("", `Use read_wiki_page("pageName") to read a specific page.`)
    return lines.join("\n")
  } catch (err) {
    return `Wiki search failed: ${(err as Error).message}`
  }
}

/** Search the Obsidian vault via the local MCP server.
 *  Falls back gracefully if the MCP server is not running. */
export async function searchObsidianVault(query: string): Promise<string> {
  if (!query?.trim()) return "Please provide a search term."

  const mcpBase = resolveObsidianMcpBaseUrl()
  try {
    const res = await fetch(`${mcpBase}/vault/search/${encodeURIComponent(query.trim())}`, {
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      if (res.status === 404) return `No Obsidian vault pages found matching: ${query}`
      return `Obsidian vault search unavailable (MCP server returned ${res.status}).`
    }
    const results: Array<{path: string; size: number}> = await res.json()
    if (!Array.isArray(results) || results.length === 0) {
      return `No Obsidian vault pages found matching: ${query}`
    }
    return [
      `Found ${results.length} page(s) in Obsidian vault matching "${query}":`,
      "",
      ...results.map(r => `• ${r.path} (${(r.size / 1024).toFixed(1)}KB)`),
      "",
      `Use read_obsidian_note("path/to/note.md") to read a specific note.`,
    ].join("\n")
  } catch {
    return "Obsidian vault search unavailable (MCP server not running). Start it with: .opencode/run_obsidian_mcp.sh"
  }
}

/** Read a specific note from the Obsidian vault via the MCP server. */
export async function readObsidianNote(notePath: string): Promise<string> {
  if (!notePath?.trim()) return "Please provide a note path (e.g. Dashboard/Live-Context/Live-Context.md)."

  const mcpBase = resolveObsidianMcpBaseUrl()
  try {
    const res = await fetch(`${mcpBase}/vault/${encodeURIComponent(notePath.trim())}`, {
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      if (res.status === 404) return `Obsidian note not found: ${notePath}`
      return `Could not read Obsidian note (MCP server returned ${res.status}).`
    }
    const data = await res.json()
    const fm = data.frontmatter || {}
    const fmSummary = Object.keys(fm).length > 0
      ? `\n\n**Frontmatter:** ${Object.entries(fm).map(([k,v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' | ')}`
      : ''
    return `# ${notePath}${fmSummary}\n\n${data.content || '(empty)'}`
  } catch {
    return "Obsidian vault unavailable (MCP server not running)."
  }
}

/** Probe whether the Obsidian MCP HTTP vault endpoints are reachable. */
export async function probeObsidianMcpAccess(): Promise<{
  online: boolean
  baseUrl: string
  sampleHits?: number
  error?: string
}> {
  const baseUrl = resolveObsidianMcpBaseUrl()
  try {
    const res = await fetch(`${baseUrl}/vault/search/Index`, {
      signal: AbortSignal.timeout(3_000),
    })
    if (!res.ok) {
      return { online: false, baseUrl, error: `HTTP ${res.status}` }
    }
    const results = await res.json()
    return {
      online: true,
      baseUrl,
      sampleHits: Array.isArray(results) ? results.length : 0,
    }
  } catch (err) {
    return { online: false, baseUrl, error: (err as Error).message }
  }
}

/** Get entity connections from wiki page wikilinks. */
export async function getEntityConnections(pageName: string): Promise<string> {
  const content = await readWikiPage(pageName)
  if (content.startsWith(`Wiki page "${pageName}" not found`)) return content

  const lines = content.split("\n")
  const sections: { heading: string; links: string[] }[] = []
  let currentSection: { heading: string; links: string[] } | null = null

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+)/)
    if (headingMatch) {
      if (currentSection) sections.push(currentSection)
      currentSection = { heading: headingMatch[1].trim(), links: [] }
      continue
    }

    if (currentSection) {
      const wikiLinks = [...line.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)]
      for (const match of wikiLinks) {
        currentSection.links.push(match[1].trim())
      }
    }
  }
  if (currentSection) sections.push(currentSection)

  const connectionSections = sections.filter(s =>
    s.heading.toLowerCase().includes("connected") ||
    s.heading.toLowerCase().includes("appears in") ||
    s.links.length > 0
  )

  if (connectionSections.length === 0) {
    return `No connections found for "${pageName}". This page may not have wikilinks.`
  }

  const output: string[] = [`Connections for "${pageName}":`]
  for (const section of connectionSections) {
    output.push(`\n## ${section.heading}`)
    for (const link of section.links) {
      output.push(`  → ${link}`)
    }
  }

  return output.join("\n")
}

/** Write or update a wiki page. Supports full overwrite or section-targeted update. */
export async function writeWiki(
  pageName: string,
  content: string,
  section?: string,
): Promise<string> {
  const sanitizedName = pageName.replace(/[^\w\s-]/g, "").trim()

  // Determine file path
  let filePath = path.join(WIKI_ENTITIES, `${sanitizedName}.md`)
  if (!fs.existsSync(filePath)) {
    filePath = path.join(WIKI_ROOT, `${sanitizedName}.md`)
  }

  if (section) {
    // Section-targeted update
    try {
      const existing = fs.readFileSync(filePath, "utf-8")
      const sectionRegex = new RegExp(
        `(## ${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n)([\\s\\S]*?)(?=\\n## |$)`,
        "i",
      )
      const match = existing.match(sectionRegex)
      if (!match) {
        return `Section "${section}" not found in page "${pageName}". The page exists but does not have a "## ${section}" heading.`
      }
      const updated = existing.replace(sectionRegex, `$1${content}\n`)
      fs.writeFileSync(filePath, updated, "utf-8")
      return `Updated section "${section}" in wiki page "${pageName}".`
    } catch {
      return `Could not update section "${section}" in "${pageName}". Page may not exist.`
    }
  } else {
    // Full page write
    try {
      const dir = path.dirname(filePath)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(filePath, content, "utf-8")
      return `Wiki page "${pageName}" ${fs.existsSync(filePath) ? "updated" : "created"} successfully.`
    } catch (err) {
      return `Failed to write wiki page "${pageName}": ${(err as Error).message}`
    }
  }
}
