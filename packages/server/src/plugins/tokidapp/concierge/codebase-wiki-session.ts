import { WIKI_ENTITIES, readWikiPage, writeWiki } from "./codebase-wiki.js"
import * as fs from "fs"
import * as path from "path"

// ── Voice Session → Wiki Update Pipeline ───────────────────

export interface SessionInsights {
  entities: string[]
  facts: Array<{
    entity: string
    content: string
    confidence: "high" | "medium" | "low"
  }>
  connections: Array<{
    from: string
    to: string
    relationship: string
  }>
}

/** Parse a voice session transcript and extract architecture insights. */
export async function extractSessionInsights(transcript: string): Promise<SessionInsights> {
  const entities: string[] = []
  const facts: SessionInsights["facts"] = []
  const connections: SessionInsights["connections"] = []

  if (!transcript?.trim()) return { entities, facts, connections }

  // List available entity names from the wiki directory
  let availableEntities: string[] = []
  try {
    if (fs.existsSync(WIKI_ENTITIES)) {
      availableEntities = fs.readdirSync(WIKI_ENTITIES)
        .filter(f => f.endsWith(".md"))
        .map(f => f.replace(/\.md$/, ""))
    }
  } catch { /* directory may not exist */ }

  // Split into sentences for analysis
  const sentences = transcript
    .split(/[.!?\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 5)

  // Relationship patterns to detect connections
  const relPatterns: Array<{ regex: RegExp; relationship: string }> = [
    { regex: /(\w+)\s+(?:sends?|transfers?|flows?\s+(?:to|into))\s+(\w+)/i, relationship: "sends to" },
    { regex: /(\w+)\s+(?:connects?|links?)\s+(?:to|with)\s+(\w+)/i, relationship: "connects to" },
    { regex: /(\w+)\s+(?:depends?\s+on|relies?\s+on)\s+(\w+)/i, relationship: "depends on" },
    { regex: /(\w+)\s+(?:distributes?\s+to|pays?|pays?\s+out\s+to)\s+(\w+)/i, relationship: "distributes to" },
    { regex: /(\w+)\s+(?:monitors?|watches?|observes?)\s+(\w+)/i, relationship: "monitors" },
    { regex: /(\w+)\s+(?:calls?|invokes?|interacts?\s+with)\s+(\w+)/i, relationship: "interacts with" },
    { regex: /(\w+)\s+(?:receives?\s+(?:from|tokens?\s+from))\s+(\w+)/i, relationship: "receives from" },
  ]

  for (const sentence of sentences) {
    const lowerSentence = sentence.toLowerCase()

    // Find which entities are mentioned in this sentence
    const mentionedEntities = availableEntities.filter(entity =>
      lowerSentence.includes(entity.toLowerCase())
    )

    // Deduplicate and add to entities list
    for (const entity of mentionedEntities) {
      if (!entities.includes(entity)) {
        entities.push(entity)
      }
    }

    // Extract facts for mentioned entities
    if (mentionedEntities.length > 0) {
      for (const entity of mentionedEntities) {
        // Determine confidence based on specificity
        const confidence: "high" | "medium" | "low" =
          mentionedEntities.length === 1 ? "high" :
          sentence.length > 30 ? "medium" : "low"

        facts.push({
          entity,
          content: sentence,
          confidence,
        })
      }
    }

    // Detect relationships between entities
    for (const pattern of relPatterns) {
      const match = sentence.match(pattern.regex)
      if (match) {
        const [, fromRaw, toRaw] = match
        const fromEntity = availableEntities.find(e => e.toLowerCase() === fromRaw.toLowerCase())
        const toEntity = availableEntities.find(e => e.toLowerCase() === toRaw.toLowerCase())
        if (fromEntity && toEntity) {
          connections.push({
            from: fromEntity,
            to: toEntity,
            relationship: pattern.relationship,
          })
        }
      }
    }
  }

  return { entities, facts, connections }
}

/** Map extracted entity names to existing wiki page filenames using fuzzy matching. */
export async function mapInsightsToEntities(insights: SessionInsights): Promise<Map<string, string>> {
  const mapping = new Map<string, string>()

  let availableFiles: string[] = []
  try {
    if (fs.existsSync(WIKI_ENTITIES)) {
      availableFiles = fs.readdirSync(WIKI_ENTITIES)
        .filter(f => f.endsWith(".md"))
        .map(f => f.replace(/\.md$/, ""))
    }
  } catch { /* directory may not exist */ }

  for (const entity of insights.entities) {
    // 1. Exact match
    const exact = availableFiles.find(f => f === entity)
    if (exact) {
      mapping.set(entity, exact)
      continue
    }

    // 2. Case-insensitive match
    const ciMatch = availableFiles.find(f => f.toLowerCase() === entity.toLowerCase())
    if (ciMatch) {
      mapping.set(entity, ciMatch)
      continue
    }

    // 3. Partial match (entity is substring of filename or vice versa)
    const partialMatch = availableFiles.find(f =>
      f.toLowerCase().includes(entity.toLowerCase()) ||
      entity.toLowerCase().includes(f.toLowerCase())
    )
    if (partialMatch) {
      mapping.set(entity, partialMatch)
      continue
    }

    // 4. Word overlap — check if significant words overlap
    const entityWords = entity.toLowerCase().split(/\W+/).filter(w => w.length > 2)
    const bestMatch = availableFiles
      .map(f => ({
        name: f,
        score: entityWords.filter(w => f.toLowerCase().includes(w)).length,
      }))
      .filter(m => m.score > 0)
      .sort((a, b) => b.score - a.score)[0]

    if (bestMatch) {
      mapping.set(entity, bestMatch.name)
    }
  }

  return mapping
}

/** Orchestrate voice session transcript → wiki update pipeline. */
export async function updateWikiFromSession(sessionId: string, transcript: string): Promise<string> {
  try {
    if (!transcript?.trim()) {
      return "No transcript content to process."
    }

    // Step 1: Extract insights from transcript
    const insights = await extractSessionInsights(transcript)
    if (insights.entities.length === 0) {
      return "No architecture entities detected in session transcript."
    }

    // Step 2: Map entity names to wiki pages
    const entityMap = await mapInsightsToEntities(insights)
    if (entityMap.size === 0) {
      return `Detected entities (${insights.entities.join(", ")}) could not be matched to existing wiki pages.`
    }

    const results: string[] = []
    const now = new Date().toISOString()

    // Step 3: For each mapped entity, append new facts
    for (const [entityName, wikiPageName] of entityMap) {
      const entityFacts = insights.facts.filter(f => f.entity === entityName)
      if (entityFacts.length === 0) continue

      // Read existing page content
      const existingContent = await readWikiPage(wikiPageName)

      // Normalize for dedup
      const normalizeForDedup = (s: string) =>
        s.toLowerCase().replace(/\s+/g, " ").replace(/[^\w\s]/g, "").trim()

      const normalizedExisting = normalizeForDedup(existingContent)

      // Filter out duplicates
      const newFacts = entityFacts.filter(fact => {
        const normalizedFact = normalizeForDedup(fact.content)
        return !normalizedExisting.includes(normalizedFact) &&
               normalizedFact.length > 10 // skip very short facts
      })

      if (newFacts.length === 0) {
        results.push(`${wikiPageName}: all facts already present (deduped).`)
        continue
      }

      // Build the new Session Insights section content
      const insightLines = newFacts.map(fact =>
        `- ${fact.content} _(confidence: ${fact.confidence})_`
      )
      const provenance = `<!-- Source: voice session ${sessionId} ${now} -->`
      const sectionContent = `${provenance}\n${insightLines.join("\n")}\n`

      // Check if Session Insights section already exists
      const sectionExists = existingContent.includes("## Session Insights")

      let writeResult: string
      if (sectionExists) {
        // Append to existing section — read and manually append
        const insertPoint = existingContent.indexOf("## Session Insights")
        // Find next section or end of file
        const afterSection = existingContent.slice(insertPoint)
        const nextSectionMatch = afterSection.match(/\n## (?!Session Insights)/)
        const insertAt = nextSectionMatch
          ? insertPoint + afterSection.indexOf(nextSectionMatch[0])
          : existingContent.length

        const updatedContent =
          existingContent.slice(0, insertAt) +
          sectionContent + "\n" +
          existingContent.slice(insertAt)

        const filePath = path.join(WIKI_ENTITIES, `${wikiPageName}.md`)
        if (fs.existsSync(filePath)) {
          fs.writeFileSync(filePath, updatedContent, "utf-8")
          writeResult = `Appended ${newFacts.length} fact(s) to existing "## Session Insights" in ${wikiPageName}.`
        } else {
          writeResult = `Could not find file for ${wikiPageName} to append insights.`
        }
      } else {
        // Create new section at end of file
        writeResult = await writeWiki(
          wikiPageName,
          `\n## Session Insights\n${sectionContent}`,
        )
      }

      results.push(writeResult)
    }

    // Step 4: Log connections if any
    if (insights.connections.length > 0) {
      const connSummary = insights.connections
        .map(c => `${c.from} → ${c.to} (${c.relationship})`)
        .join("; ")
      results.push(`Connections noted: ${connSummary}`)
    }

    return `Wiki update complete for session ${sessionId}:\n${results.join("\n")}`
  } catch (err) {
    return `Wiki update failed: ${(err as Error).message}`
  }
}
