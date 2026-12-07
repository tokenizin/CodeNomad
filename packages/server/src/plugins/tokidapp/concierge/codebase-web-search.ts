// ── Web Search ────────────────────────────────────────────

/** Known venue official websites for site-restricted member searches.
 *  Members searching for venue info will be restricted to these domains.
 *  Admins can search all sites. Add new venue domains here as they onboard. */
const VENUE_SEARCH_DOMAINS: string[] = [
  "redrubyclub.com",
  "tokenizin.com",
  "starworksglobal.com",
  // Add new venue domains below:
  // "example-venue.com",
]

/** Perform a web search using Tavily Search API (AI-optimized, 1000 free queries/month).
 *  Requires TAVILY_API_KEY env var. Get one free at https://tavily.com
 *  Returns a text summary of up to 10 search results with titles, snippets, and URLs.
 *
 *  @param query - The search query
 *  @param numResults - Results to return (1-10, default 5)
 *  @param sites - Search scope: "all" (unrestricted, default), "venues" (venue official sites only),
 *                 or a comma-separated list of domains. Members should use "venues" for venue-related queries. */
export async function googleSearch(
  query: string,
  numResults: number = 5,
  sites?: "all" | "venues" | string,
): Promise<string> {
  const apiKey = process.env.TAVILY_API_KEY
  if (!apiKey) {
    return "Web search requires TAVILY_API_KEY environment variable. Get a free key at https://tavily.com, add it to .env, and restart the server."
  }

  // Resolve include_domains based on sites parameter
  let includeDomains: string[] = []
  if (sites === "venues") {
    includeDomains = [...VENUE_SEARCH_DOMAINS]
  } else if (sites && sites !== "all") {
    // Custom comma-separated domain list
    includeDomains = sites.split(",").map(s => s.trim()).filter(Boolean)
  }
  // "all" or undefined = empty array = search everything

  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: "basic",
        max_results: Math.min(Math.max(numResults, 1), 10),
        include_answer: false,
        include_domains: includeDomains,
        exclude_domains: [],
      }),
      signal: AbortSignal.timeout(15000),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => "")
      return `Web search API error (${res.status}): ${errText.slice(0, 200)}`
    }

    const data = await res.json()
    const results = data.results || []
    if (results.length === 0) return `No search results found for "${query}".`

    const scopeLabel = includeDomains.length > 0
      ? ` (searched within: ${includeDomains.join(", ")})`
      : " (all web)"
    const lines: string[] = [`**Search results for:** ${query}${scopeLabel}\n`]
    for (let i = 0; i < results.length; i++) {
      const item = results[i]
      const title = (item.title || "").trim()
      const snippet = (item.content || item.snippet || "").trim()
      const link = (item.url || "").trim()
      lines.push(`${i + 1}. **${title}**`)
      if (snippet) lines.push(`   ${snippet}`)
      if (link) lines.push(`   ${link}`)
      lines.push("")
    }
    return lines.join("\n").slice(0, 4000)
  } catch (err) {
    return `Web search failed: ${(err as Error).message}`
  }
}
