import { WIKI_ENTITIES, WIKI_ROOT, WIKI_ROOTS, readWikiPage, writeWiki } from "./codebase-wiki.js"
import * as fs from "fs"
import * as path from "path"

// ── Raw Source Compilation Pipeline ───────────────────────────

/** Directory for unprocessed source material (meeting notes, transcripts, design docs). */
const WIKI_RAW = path.join(WIKI_ROOT, "raw")

export interface ExtractedConcepts {
  entityMentions: Array<{
    name: string
    confidence: "high" | "medium" | "low"
    context: string
  }>
  facts: Array<{
    content: string
    relatedEntities: string[]
  }>
  relationships: Array<{
    from: string
    to: string
    description: string
  }>
}

/** Scan content for wiki entity name mentions, extract facts and relationships. */
export function extractConcepts(content: string): ExtractedConcepts {
  const entityMentions: ExtractedConcepts["entityMentions"] = []
  const facts: ExtractedConcepts["facts"] = []
  const relationships: ExtractedConcepts["relationships"] = []

  if (!content?.trim()) return { entityMentions, facts, relationships }

  // Load entity names from all wiki roots
  const availableEntities: string[] = []
  const seenEntities = new Set<string>()
  for (const root of WIKI_ROOTS) {
    try {
      if (!fs.existsSync(root)) continue
      const entries = fs.readdirSync(root, { withFileTypes: true })
      const files = entries.filter(e => e.isFile() && e.name.endsWith(".md")).map(e => e.name.replace(/\.md$/, ""))
      const subdirFiles: string[] = []
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        try {
          const subEntries = fs.readdirSync(path.join(root, entry.name))
          subdirFiles.push(
            ...subEntries.filter(f => f.endsWith(".md")).map(f => f.replace(/\.md$/, ""))
          )
        } catch { /* skip */ }
      }
      for (const name of [...files, ...subdirFiles]) {
        const lower = name.toLowerCase()
        if (!seenEntities.has(lower)) {
          seenEntities.add(lower)
          availableEntities.push(name)
        }
      }
    } catch { /* skip unreadable */ }
  }

  // Split into paragraphs for context-aware extraction
  const paragraphs = content
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(p => p.length > 10)

  // Relationship patterns to detect connections
  const relPatterns: Array<{ regex: RegExp; description: string }> = [
    { regex: /(\w[\w\s]*\w)\s+(?:sends?|transfers?|flows?\s+(?:to|into))\s+(\w[\w\s]*\w)/i, description: "sends to" },
    { regex: /(\w[\w\s]*\w)\s+(?:connects?|links?)\s+(?:to|with)\s+(\w[\w\s]*\w)/i, description: "connects to" },
    { regex: /(\w[\w\s]*\w)\s+(?:depends?\s+on|relies?\s+on)\s+(\w[\w\s]*\w)/i, description: "depends on" },
    { regex: /(\w[\w\s]*\w)\s+(?:distributes?\s+to|pays?|pays?\s+out\s+to)\s+(\w[\w\s]*\w)/i, description: "distributes to" },
    { regex: /(\w[\w\s]*\w)\s+(?:monitors?|watches?|observes?)\s+(\w[\w\s]*\w)/i, description: "monitors" },
    { regex: /(\w[\w\s]*\w)\s+(?:calls?|invokes?|interacts?\s+with)\s+(\w[\w\s]*\w)/i, description: "interacts with" },
    { regex: /(\w[\w\s]*\w)\s+(?:receives?\s+(?:from|tokens?\s+from))\s+(\w[\w\s]*\w)/i, description: "receives from" },
    { regex: /(\w[\w\s]*\w)\s+(?:→|->)\s+(\w[\w\s]*\w)/i, description: "leads to" },
  ]

  for (const paragraph of paragraphs) {
    const sentences = paragraph
      .split(/[.!?\n]+/)
      .map(s => s.trim())
      .filter(s => s.length > 5)

    for (const sentence of sentences) {
      const lowerSentence = sentence.toLowerCase()

      // Find which entities are mentioned in this sentence
      const mentionedEntities = availableEntities.filter(entity =>
        lowerSentence.includes(entity.toLowerCase())
      )

      if (mentionedEntities.length > 0) {
        // Record entity mentions
        for (const entity of mentionedEntities) {
          const existing = entityMentions.find(m => m.name === entity && m.context === sentence)
          if (!existing) {
            const confidence: "high" | "medium" | "low" =
              mentionedEntities.length === 1 ? "high" :
              sentence.length > 40 ? "medium" : "low"
            entityMentions.push({ name: entity, confidence, context: sentence })
          }
        }

        // Extract a fact for this sentence
        const relatedEntities = mentionedEntities
        const normalizedFact = sentence.toLowerCase().replace(/\s+/g, " ").trim()
        const isDuplicate = facts.some(f =>
          f.content.toLowerCase().replace(/\s+/g, " ").trim() === normalizedFact
        )
        if (!isDuplicate && sentence.length > 15) {
          facts.push({ content: sentence, relatedEntities })
        }
      }

      // Detect relationships between entities
      for (const pattern of relPatterns) {
        const match = sentence.match(pattern.regex)
        if (match) {
          const [, fromRaw, toRaw] = match
          const fromEntity = availableEntities.find(e =>
            e.toLowerCase() === fromRaw.trim().toLowerCase()
          )
          const toEntity = availableEntities.find(e =>
            e.toLowerCase() === toRaw.trim().toLowerCase()
          )
          if (fromEntity && toEntity && fromEntity !== toEntity) {
            const exists = relationships.some(r =>
              r.from === fromEntity && r.to === toEntity
            )
            if (!exists) {
              relationships.push({
                from: fromEntity,
                to: toEntity,
                description: pattern.description,
              })
            }
          }
        }
      }
    }
  }

  return { entityMentions, facts, relationships }
}

export interface CompilationReport {
  source: string
  entitiesFound: string[]
  factsExtracted: number
  pagesUpdated: string[]
  duplicatesSkipped: number
  newSectionsCreated: string[]
}

/** Compile a raw source file into wiki updates.
 *  Reads a markdown file from the raw directory, extracts concepts,
 *  maps them to wiki entities, and updates pages (or previews in dry-run). */
export async function compileToWiki(
  sourcePath: string,
  dryRun: boolean = false,
): Promise<string> {
  try {
    // Resolve and validate source path
    const fullSourcePath = path.isAbsolute(sourcePath)
      ? sourcePath
      : path.join(WIKI_RAW, sourcePath)

    if (!fs.existsSync(fullSourcePath)) {
      return `Source file not found: ${sourcePath}. Place files in docs/starworld/raw/ subdirectories.`
    }

    const content = fs.readFileSync(fullSourcePath, "utf-8")
    if (!content?.trim()) {
      return "Source file is empty — nothing to compile."
    }

    // Step 1: Extract concepts from raw content
    const concepts = extractConcepts(content)

    if (concepts.entityMentions.length === 0) {
      return "No architecture entities detected in source material. Entities must match filenames in docs/starworld/entities/."
    }

    // Step 2: Map entity mentions to wiki pages (fuzzy match)
    const uniqueEntityNames = [...new Set(concepts.entityMentions.map(m => m.name))]

    // Normalize for dedup (reuse pattern from updateWikiFromSession)
    const normalizeForDedup = (s: string) =>
      s.toLowerCase().replace(/\s+/g, " ").replace(/[^\w\s]/g, "").trim()

    const now = new Date().toISOString()
    const shortSource = sourcePath.split("/").pop() || sourcePath

    const report: CompilationReport = {
      source: sourcePath,
      entitiesFound: uniqueEntityNames,
      factsExtracted: concepts.facts.length,
      pagesUpdated: [],
      duplicatesSkipped: 0,
      newSectionsCreated: [],
    }

    // Step 3: For each entity, update the wiki page
    for (const entityName of uniqueEntityNames) {
      // Find matching wiki page (exact or case-insensitive)
      let wikiPageName = entityName
      try {
        if (fs.existsSync(WIKI_ENTITIES)) {
          const files = fs.readdirSync(WIKI_ENTITIES)
          const match = files
            .filter(f => f.endsWith(".md"))
            .find(f => f.replace(/\.md$/, "").toLowerCase() === entityName.toLowerCase())
          if (match) wikiPageName = match.replace(/\.md$/, "")
        }
      } catch { /* fall back to entityName */ }

      // Get facts for this entity
      const entityFacts = concepts.facts.filter(f => f.relatedEntities.includes(entityName))
      if (entityFacts.length === 0) continue

      // Read existing page content
      const existingContent = await readWikiPage(wikiPageName)
      const normalizedExisting = normalizeForDedup(existingContent)

      // Filter out duplicates
      const newFacts = entityFacts.filter(fact => {
        const normalizedFact = normalizeForDedup(fact.content)
        return !normalizedExisting.includes(normalizedFact) &&
               normalizedFact.length > 10
      })

      report.duplicatesSkipped += entityFacts.length - newFacts.length

      if (newFacts.length === 0) continue

      // Build the new Compiled Insights section content
      const factLines = newFacts.map(fact =>
        `- ${fact.content}`
      )
      const provenance = `<!-- Compiled from: ${shortSource} ${now} -->`
      const sectionContent = `${provenance}\n${factLines.join("\n")}\n`

      if (dryRun) {
        report.pagesUpdated.push(`${wikiPageName} (dry-run: would add ${newFacts.length} fact(s))`)
        continue
      }

      // Check if Compiled Insights section already exists
      const sectionHeading = "## Compiled Insights"
      const sectionExists = existingContent.includes(sectionHeading)

      const filePath = path.join(WIKI_ENTITIES, `${wikiPageName}.md`)
      if (!fs.existsSync(filePath)) {
        // Try wiki root
        const altPath = path.join(WIKI_ROOT, `${wikiPageName}.md`)
        if (!fs.existsSync(altPath)) continue
      }

      const targetPath = fs.existsSync(filePath)
        ? filePath
        : path.join(WIKI_ROOT, `${wikiPageName}.md`)

      try {
        if (sectionExists) {
          // Append to existing Compiled Insights section
          const existing = fs.readFileSync(targetPath, "utf-8")
          const insertPoint = existing.indexOf(sectionHeading)
          const afterSection = existing.slice(insertPoint)
          const nextSectionMatch = afterSection.match(/\n## (?!Compiled Insights)/)
          const insertAt = nextSectionMatch
            ? insertPoint + afterSection.indexOf(nextSectionMatch[0])
            : existing.length

          const updatedContent =
            existing.slice(0, insertAt) +
            sectionContent + "\n" +
            existing.slice(insertAt)

          fs.writeFileSync(targetPath, updatedContent, "utf-8")
          report.pagesUpdated.push(`${wikiPageName} (+${newFacts.length} facts appended)`)
        } else {
          // Create new section at end of file
          const writeResult = await writeWiki(
            wikiPageName,
            `\n${sectionHeading}\n${sectionContent}`,
          )
          if (writeResult.includes("successfully")) {
            report.pagesUpdated.push(`${wikiPageName} (new section created)`)
            report.newSectionsCreated.push(wikiPageName)
          } else {
            report.pagesUpdated.push(`${wikiPageName} (write: ${writeResult})`)
          }
        }
      } catch (err) {
        report.pagesUpdated.push(`${wikiPageName} (error: ${(err as Error).message})`)
      }
    }

    // Step 4: Log relationships if any
    const relSummary = concepts.relationships.length > 0
      ? `\nRelationships detected: ${concepts.relationships.map(r => `${r.from} ${r.description} ${r.to}`).join("; ")}`
      : ""

    const mode = dryRun ? " (dry-run)" : ""
    return `Compilation report${mode} for ${sourcePath}:\n` +
      `• Entities found: ${report.entitiesFound.length} (${report.entitiesFound.join(", ")})\n` +
      `• Facts extracted: ${report.factsExtracted}\n` +
      `• Pages updated: ${report.pagesUpdated.length}${report.pagesUpdated.length > 0 ? "\n  " + report.pagesUpdated.join("\n  ") : ""}\n` +
      `• Duplicates skipped: ${report.duplicatesSkipped}\n` +
      `• New sections created: ${report.newSectionsCreated.length}${report.newSectionsCreated.length > 0 ? " (" + report.newSectionsCreated.join(", ") + ")" : ""}` +
      relSummary
  } catch (err) {
    return `Compilation failed: ${(err as Error).message}`
  }
}
