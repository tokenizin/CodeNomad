import { apiGet, apiPost } from "../orchestrator/starguard-client.js"
import { execSync } from "child_process"
import * as fs from "fs"
import * as path from "path"

// ── Knowledge Base ─────────────────────────────────────────────

/** Query the StarCARD architecture knowledge base via StarGuard.
 *  Searches entities by keyword, domain, or category. Returns a
 *  human-readable summary of matching entities, relations, and diagrams. */
export async function queryKnowledgeBase(
  query: string,
  domain?: string,
  category?: string,
): Promise<string> {
  const params: Record<string, string> = {}
  if (query?.trim()) params.search = query.trim()
  if (domain?.trim()) params.domain = domain.trim()
  if (category?.trim()) params.category = category.trim()
  params.limit = "10"

  try {
    const res = await apiGet("/api/architecture/entities", params)
    if (!res.ok) {
      return `Knowledge base unavailable (${res.status}). Try investigate_codebase instead.`
    }
    const data = await res.json()
    const entities = data.entities || data || []
    if (!Array.isArray(entities) || entities.length === 0) {
      return "No matching entities found in the architecture knowledge base."
    }

    return entities.map((e: any) => {
      const lines = [
        `• ${e.name || e.stableId || "(unnamed)"}`,
        e.stableId ? `  ID: ${e.stableId}` : undefined,
        e.domain ? `  Domain: ${e.domain}` : undefined,
        e.category ? `  Category: ${e.category}` : undefined,
        e.description ? `  ${e.description.slice(0, 200)}` : undefined,
      ].filter(Boolean).join("\n")
      return lines
    }).join("\n\n")
  } catch (err) {
    return `Knowledge base query failed: ${(err as Error).message}`
  }
}

/** Query the chat-derived knowledge base via StarGuard semantic search. */
export async function queryChatKnowledgeBase(
  query: string,
  collection?: string,
  topK?: number,
): Promise<string> {
  if (!query?.trim()) {
    return "Please provide a search query."
  }

  try {
    const res = await apiPost("/api/knowledge/search", {
      query: query.trim(),
      collection: collection?.trim() || undefined,
      topK: topK ?? 8,
    })
    if (!res.ok) {
      return `Chat knowledge base unavailable (${res.status}). Try query_knowledge_base instead.`
    }
    const data = await res.json()
    const hits = data.hits || []
    if (!Array.isArray(hits) || hits.length === 0) {
      return "No matching knowledge found in the chat-derived knowledge base."
    }

    return hits.map((h: any) => {
      const e = h.entity || {}
      const lines = [
        `• ${e.name || "(unnamed)"} [${e.category || "unknown"}]`,
        e.sourceType ? `  Source: ${e.sourceType}` : undefined,
        e.collection ? `  Collection: ${e.collection}` : undefined,
        h.content ? `  ${h.content.slice(0, 240)}` : undefined,
        h.score ? `  Score: ${(h.score * 100).toFixed(1)}%` : undefined,
      ].filter(Boolean).join("\n")
      return lines
    }).join("\n\n")
  } catch (err) {
    return `Chat knowledge base query failed: ${(err as Error).message}`
  }
}

/** Get a compact digest of key knowledge sources for prompt enrichment.
 *  Includes architecture entities with descriptions + project-intelligence docs,
 *  ecosystem architecture references, domain policies, ZenStack schema summary,
 *  and Solidity contract overview. Returns a plain-text digest (target: ≤4000 chars). */
export async function getArchitectureDigest(): Promise<string> {
  const parts: string[] = []
  const KB = path.resolve(process.cwd(), "..")

  // 0. Core ecosystem identity — always present
  parts.push("## StarWORLD Ecosystem Overview")
  parts.push("StarWORLD is a multi-chain Web3 ecosystem portal with:")
  parts.push("- Smart contracts on Sepolia (testnet) and BSC (mainnet)")
  parts.push("- Membership system with tiers (Free/Standard/Participatory)")
  parts.push("- StarXP reward points for venue purchases")
  parts.push("- Revenue sharing via RevenuePool + DynamicSplitter")
  parts.push("- Cross-chain bridge (Sepolia ↔ BSC)")
  parts.push("- NFT membership cards (StarCard, ERC-4907)")
  parts.push("- AI concierge (TokiDAPP) with voice + text")
  parts.push("- NomadWorks 25-agent SDLC orchestration")
  parts.push("")

  // 1. Architecture entities from StarGuard API — include descriptions
  try {
    const res = await apiGet("/api/architecture/entities", { limit: "30" })
    if (res.ok) {
      const data = await res.json()
      const entities = data.entities || data || []
      if (Array.isArray(entities) && entities.length > 0) {
        parts.push("## Key Architecture Entities")
        const byDomain = new Map<string, Array<{ name: string; stableId: string; description: string; category: string }>>()
        for (const e of entities) {
          const domain = e.domain || "GENERAL"
          if (!byDomain.has(domain)) byDomain.set(domain, [])
          byDomain.get(domain)!.push({
            name: e.name || e.stableId || "(unnamed)",
            stableId: e.stableId || "",
            description: (e.description || "").slice(0, 150),
            category: e.category || "",
          })
        }
        for (const [domain, ents] of byDomain) {
          parts.push(`\n### ${domain}`)
          for (const e of ents.slice(0, 8)) {
            const desc = e.description ? ` — ${e.description}` : ""
            parts.push(`- ${e.name} (${e.stableId}) [${e.category}]${desc}`)
          }
        }
      }
    }
  } catch { /* skip — API unavailable */ }

  // 2. ZenStack schema summary — model names and key relationships
  try {
    const schemaPath = path.resolve(KB, "zenstack/schema.zmodel")
    if (fs.existsSync(schemaPath)) {
      const schemaContent = fs.readFileSync(schemaPath, "utf-8")
      // Extract model names (lines starting with "model ")
      const modelNames = [...schemaContent.matchAll(/^model\s+(\w+)/gm)].map(m => m[1])
      // Extract enum names
      const enumNames = [...schemaContent.matchAll(/^enum\s+(\w+)/gm)].map(m => m[1])
      // Extract procedure names
      const procNames = [...schemaContent.matchAll(/^(?:mutation\s+)?procedure\s+(\w+)/gm)].map(m => m[1])

      if (modelNames.length > 0) {
        parts.push("\n## ZenStack Data Models (66 models)")
        // Group models by domain prefix
        const domainGroups: Record<string, string[]> = {}
        for (const name of modelNames) {
          const prefix = name.match(/^(TokiDAPP|StarXP|Venue|Membership|Capital|SAFT|Ticket|Revenue|Drink|Merchant|Region|Treasury|Linked|VenueAccess|Promoter|Referral|Nonce|Client|Invoice|Contract|Document|Audit|Security|Architecture|Entity|Diagram|NomadWorks|AI|Causal|Node|Tool|Nav|Page)/i)?.[1] || "Core"
          if (!domainGroups[prefix]) domainGroups[prefix] = []
          domainGroups[prefix].push(name)
        }
        for (const [group, names] of Object.entries(domainGroups).slice(0, 10)) {
          parts.push(`- ${group}: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` (+${names.length - 6})` : ""}`)
        }
      }
      if (enumNames.length > 0) {
        parts.push(`- Enums: ${enumNames.slice(0, 10).join(", ")}${enumNames.length > 10 ? ` (+${enumNames.length - 10})` : ""}`)
      }
      if (procNames.length > 0) {
        parts.push(`- Procedures: ${procNames.join(", ")}`)
      }
    }
  } catch { /* skip */ }

  // 3. Solidity contracts overview
  try {
    const contractsDir = path.resolve(KB, "solidity/contracts")
    if (fs.existsSync(contractsDir)) {
      const contractFiles = fs.readdirSync(contractsDir).filter(f => f.endsWith(".sol"))
      if (contractFiles.length > 0) {
        parts.push("\n## Solidity Contracts")
        // Group by directory
        const groups: Record<string, string[]> = {}
        for (const file of contractFiles) {
          const parts2 = file.replace(".sol", "").split(/(?=[A-Z])/)
          const prefix = parts2[0] || "Other"
          if (!groups[prefix]) groups[prefix] = []
          groups[prefix].push(file.replace(".sol", ""))
        }
        for (const [group, names] of Object.entries(groups).slice(0, 8)) {
          parts.push(`- ${group}: ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` (+${names.length - 5})` : ""}`)
        }
        parts.push(`- Total: ${contractFiles.length} contract files`)
      }
    }
  } catch { /* skip */ }

  // 4. Project-intelligence files (prioritize critical/high)
  const piDir = path.resolve(KB, ".opencode/context/project-intelligence")
  if (fs.existsSync(piDir)) {
    const piFiles = fs.readdirSync(piDir).filter(f => f.endsWith(".md"))
    const critical: string[] = []
    const high: string[] = []
    for (const file of piFiles) {
      try {
        const content = fs.readFileSync(path.join(piDir, file), "utf-8")
        const prio = content.match(/Priority:\s*(\w+)/i)
        const prioVal = prio ? prio[1].toLowerCase() : "normal"
        const name = file.replace(/\.md$/, "")
        if (prioVal === "critical") critical.push(name)
        else if (prioVal === "high") high.push(name)
      } catch { /* skip */ }
    }
    if (critical.length > 0) {
      parts.push("\n## Project Intelligence (critical)")
      parts.push(critical.join(", "))
    }
    if (high.length > 0) {
      parts.push("## Project Intelligence (high)")
      parts.push(high.slice(0, 8).join(", "))
    }
  }

  // 5. Ecosystem architecture deep-dives
  const ecoDir = path.resolve(KB, "docs/architecture/ecosystem")
  if (fs.existsSync(ecoDir)) {
    const ecoFiles = fs.readdirSync(ecoDir).filter(f => f.endsWith(".md"))
    if (ecoFiles.length > 0) {
      parts.push("\n## Ecosystem Architecture Docs")
      parts.push(ecoFiles.map(f => f.replace(/\.md$/, "")).join(", "))
    }
  }

  // 6. NomadWorks domain policies
  const polDir = path.resolve(KB, ".nomadworks/policies")
  if (fs.existsSync(polDir)) {
    const polFiles = fs.readdirSync(polDir).filter(f => f.endsWith(".md"))
    if (polFiles.length > 0) {
      const polNames = polFiles.map(f => f.replace(/\.md$/, "")).filter(n => n !== "README")
      parts.push("\n## Domain Policies")
      parts.push(polNames.join(", "))
    }
  }

  // 7. NomadWorks agents available
  try {
    const nomadDir = path.resolve(KB, ".nomadworks")
    const agentsFile = path.join(nomadDir, "nomadworks.yaml")
    if (fs.existsSync(agentsFile)) {
      const agentContent = fs.readFileSync(agentsFile, "utf-8")
      const agentSlugs = [...agentContent.matchAll(/slug:\s*(\w+)/g)].map(m => m[1])
      if (agentSlugs.length > 0) {
        parts.push("\n## NomadWorks Agents")
        parts.push(agentSlugs.join(", "))
      }
    }
  } catch { /* skip */ }

  // 8. Key deployment addresses
  try {
    const deployPath = path.resolve(KB, "src/data/sepolia-deployments.ts")
    if (fs.existsSync(deployPath)) {
      const deployContent = fs.readFileSync(deployPath, "utf-8")
      // Extract contract names from the deployment map
      const contractNames = [...deployContent.matchAll(/["']?(\w+)["']?\s*:\s*["']?(0x[a-fA-F0-9]{40})/g)]
        .slice(0, 10)
        .map(m => `${m[1]}: ${m[2].slice(0, 6)}...${m[2].slice(-4)}`)
      if (contractNames.length > 0) {
        parts.push("\n## Sepolia Deployments")
        parts.push(contractNames.join(", "))
      }
    }
  } catch { /* skip */ }

  // 9. Active SCRs — recently approved or in-progress spec changes
  try {
    const scrsDir = path.resolve(KB, "docs/scrs")
    if (fs.existsSync(scrsDir)) {
      const scrFiles = fs.readdirSync(scrsDir)
        .filter(f => f.endsWith(".md") && f !== "current.md" && f !== "done.md")
        .sort()
        .reverse()
        .slice(0, 8)
      if (scrFiles.length > 0) {
        parts.push("\n## Recent Spec Change Requests (SCRs)")
        for (const file of scrFiles) {
          try {
            const content = fs.readFileSync(path.join(scrsDir, file), "utf-8")
            const title = content.match(/^# (.+)$/m)?.[1] || file.replace(".md", "")
            const status = content.match(/status:\s*(\w+)/i)?.[1] || "unknown"
            parts.push(`- ${file} — ${title} [${status}]`)
          } catch { /* skip file */ }
        }
      }
    }
  } catch { /* skip */ }

  // 10. Current active tasks from current.md
  try {
    const currentFile = path.resolve(KB, "tasks/current.md")
    if (fs.existsSync(currentFile)) {
      const content = fs.readFileSync(currentFile, "utf-8")
      // Extract task entries (lines starting with - **TASK)
      const taskLines: string[] = []
      let inActive = false
      for (const line of content.split("\n")) {
        if (line.startsWith("## Active")) inActive = true
        else if (line.startsWith("## ")) inActive = false
        if (inActive && line.includes("**TASK")) {
          taskLines.push(line.replace(/^-\s+/, "").replace(/\*\*/g, "").trim())
        }
      }
      if (taskLines.length > 0) {
        parts.push("\n## Active Tasks")
        for (const t of taskLines.slice(0, 8)) {
          parts.push(`- ${t}`)
        }
      }
    }
  } catch { /* skip */ }

  // 11. Recent discussions
  try {
    const discDir = path.resolve(KB, "tasks/discussions")
    if (fs.existsSync(discDir)) {
      const discFiles = fs.readdirSync(discDir)
        .filter(f => f.endsWith(".md"))
        .sort()
        .reverse()
        .slice(0, 5)
      if (discFiles.length > 0) {
        parts.push("\n## Recent Discussions")
        for (const file of discFiles) {
          try {
            const content = fs.readFileSync(path.join(discDir, file), "utf-8")
            const title = content.match(/^# (.+)$/m)?.[1] || file.replace(".md", "")
            parts.push(`- ${title}`)
          } catch { /* skip */ }
        }
      }
    }
  } catch { /* skip */ }

  // 12. Git workspace state — branch and uncommitted changes
  try {
    const gitDir = path.resolve(KB, ".git")
    if (fs.existsSync(gitDir)) {
      const branch = execSync("git rev-parse --abbrev-ref HEAD 2>/dev/null", {
        cwd: KB, encoding: "utf-8", maxBuffer: 1024 * 16,
      }).trim()
      const changed = execSync("git status --porcelain 2>/dev/null | wc -l", {
        cwd: KB, encoding: "utf-8", maxBuffer: 1024 * 16,
      }).trim()
      const ahead = execSync("git log --oneline @{u}..HEAD 2>/dev/null | wc -l", {
        cwd: KB, encoding: "utf-8", maxBuffer: 1024 * 16,
      }).trim()
      if (branch) {
        parts.push("\n## Workspace State")
        parts.push(`- Branch: ${branch}`)
        parts.push(`- Uncommitted files: ${changed || "0"}`)
        if (ahead && ahead !== "0") parts.push(`- Commits ahead of remote: ${ahead}`)
      }
    }
  } catch { /* skip */ }

  // 13. Consumer FAQ — frequently asked questions for the concierge
  try {
    const faqPath = path.resolve(KB, "docs/product/CONCIERGE_FAQ.md")
    if (fs.existsSync(faqPath)) {
      const faqContent = fs.readFileSync(faqPath, "utf-8")
      // Extract the core Q&A sections — skip frontmatter and index
      const qaSections: string[] = []
      let currentSection = ""
      let inQuestion = false
      for (const line of faqContent.split("\n")) {
        if (line.startsWith("## ")) {
          currentSection = line.replace("## ", "").trim()
          inQuestion = false
        } else if (line.startsWith("**") && line.includes("?") && line.endsWith("**")) {
          // Question line — bold with question mark
          inQuestion = true
          if (qaSections.length < 25) { // limit to top 25 Q&A pairs
            qaSections.push(`- ${line.replace(/\*\*/g, "").trim()}`)
          }
        } else if (inQuestion && line.trim() && !line.startsWith("|") && !line.startsWith("#")) {
          // Answer continuation
          if (qaSections.length > 0 && qaSections.length <= 25) {
            const last = qaSections.length - 1
            const answer = line.trim()
            if (answer && !answer.startsWith("- ") && !answer.startsWith("|")) {
              qaSections[last] = qaSections[last] + ` ${answer}`
            }
          }
        }
      }
      if (qaSections.length > 0) {
        parts.push("\n## Consumer FAQ — Common Questions")
        parts.push("Answer these questions directly from this section when users ask about membership, entry, tokens, or support.")
        for (const qa of qaSections.slice(0, 20)) {
          parts.push(qa)
        }
      }
    }
  } catch { /* skip */ }

  return parts.length > 0 ? parts.join("\n") : ""
}
