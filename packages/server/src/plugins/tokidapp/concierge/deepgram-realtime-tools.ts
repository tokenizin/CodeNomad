import { voiceOrchestratorToolDefinitions } from "./voice-orchestrator-tools"

/**
 * Tool definitions in OpenAI function-calling format.
 * Used with Ollama and cloud LLMs that support tool use.
 * Same tool set as openai-realtime.ts for feature parity.
 */
export const tools = [
  {
    type: "function" as const,
    name: "wait_for_user",
    description: "Call when audio is silence, background noise, or speech not addressed to you. Ends the turn without a spoken reply.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "parse_commands",
    description: "Parse user input for commands, @agent mentions, [A→B: directives], pipeline syntax (A|B|C), and #tags. Returns structured interpretations you can act on. Call this FIRST when the user uses /commands, @mentions, [brackets], pipes, or any structured syntax.",
    parameters: {
      type: "object" as const,
      properties: {
        input: { type: "string" as const, description: "The full raw user input text to parse for commands" },
      },
      required: ["input"],
    },
  },
  {
    type: "function" as const,
    name: "investigate_codebase",
    description: "Search the codebase by filename or identifier. Use this when you need specific import paths, class names, function names, or TypeScript types.",
    parameters: {
      type: "object" as const,
      properties: {
        query: { type: "string" as const, description: "2-5 specific keywords or identifiers" },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "query_knowledge_base",
    description: "Query the StarCARD architecture knowledge base for entities (contracts, chains, venues, tokens, actors, diagrams).",
    parameters: {
      type: "object" as const,
      properties: {
        query: { type: "string" as const, description: "Free-text search (name, description, or keyword)" },
        domain: { type: "string" as const, description: "Filter by domain" },
        category: { type: "string" as const, description: "Filter by category" },
      },
    },
  },
  {
    type: "function" as const,
    name: "query_chat_knowledge_base",
    description: "Query the chat-derived knowledge base for facts, links, and conversations extracted from WhatsApp/TokiDAPP chats.",
    parameters: {
      type: "object" as const,
      properties: {
        query: { type: "string" as const, description: "Free-text semantic search query" },
        collection: { type: "string" as const, description: "Optional collection name to narrow the search" },
        topK: { type: "number" as const, description: "Maximum number of results (default 8)" },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "get_sepolia_deployments",
    description: "Get all known Sepolia testnet contract addresses for the StarCARD ecosystem.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "run_tests",
    description: "Run the test suite and return pass/fail results with duration.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "git_status",
    description: "Check current git branch, uncommitted changes, and recent commits.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "generate_feature",
    description: "Create new pages, components, or API routes. Specify the type and name.",
    parameters: {
      type: "object" as const,
      properties: {
        prompt: { type: "string" as const, description: "Description of what to generate" },
      },
      required: ["prompt"],
    },
  },
  {
    type: "function" as const,
    name: "git_commit_push",
    description: "Commit all staged changes and push to the current branch on the remote.",
    parameters: {
      type: "object" as const,
      properties: {
        commitMsg: { type: "string" as const, description: "Commit message describing the changes" },
      },
      required: ["commitMsg"],
    },
  },
  {
    type: "function" as const,
    name: "trigger_deploy",
    description: "Trigger a Vercel deployment via the configured deploy hook URL.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "check_deploy_status",
    description: "Check the latest Vercel deployment status.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "spawn_agent",
    description: "Spawn an OpenCode/OpenCoder/OpenAgent workspace for autonomous task execution.",
    parameters: {
      type: "object" as const,
      properties: {
        prompt: { type: "string" as const, description: "Description of the agent's task" },
        context: { type: "string" as const, description: "Context summary for the spawned agent" },
      },
      required: ["prompt"],
    },
  },
  {
    type: "function" as const,
    name: "read_file",
    description: "Read a file or list a directory.",
    parameters: {
      type: "object" as const,
      properties: {
        filePath: { type: "string" as const, description: "Path to the file or directory" },
      },
      required: ["filePath"],
    },
  },
  {
    type: "function" as const,
    name: "vision_analyze",
    description: "Analyze an image using AI vision.",
    parameters: {
      type: "object" as const,
      properties: {
        imageUrl: { type: "string" as const, description: "URL of the image" },
        prompt: { type: "string" as const, description: "Question about the image" },
      },
      required: ["imageUrl"],
    },
  },
  {
    type: "function" as const,
    name: "run_lint",
    description: "Run the project linter and return error/warning counts.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "run_typecheck",
    description: "Run TypeScript type checking (tsc --noEmit).",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "web_search",
    description: "Search the web for current information using Tavily web search.",
    parameters: {
      type: "object" as const,
      properties: {
        query: { type: "string" as const, description: "The search query" },
        numResults: { type: "number" as const, description: "Number of results (1-10)" },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "read_wiki_page",
    description: "Read a wiki entity page from the StarCARD architecture wiki.",
    parameters: {
      type: "object" as const,
      properties: {
        pageName: { type: "string" as const, description: "Entity page name" },
      },
      required: ["pageName"],
    },
  },
  {
    type: "function" as const,
    name: "search_wiki",
    description: "Search the StarCARD architecture wiki by keyword.",
    parameters: {
      type: "object" as const,
      properties: {
        query: { type: "string" as const, description: "Search terms" },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "get_entity_connections",
    description: "Get all connections (wikilinks) for a wiki entity.",
    parameters: {
      type: "object" as const,
      properties: {
        pageName: { type: "string" as const, description: "Entity page name" },
      },
      required: ["pageName"],
    },
  },
  {
    type: "function" as const,
    name: "write_to_wiki",
    description: "Update a wiki entity page.",
    parameters: {
      type: "object" as const,
      properties: {
        pageName: { type: "string" as const, description: "Entity page name to update" },
        content: { type: "string" as const, description: "New content" },
        section: { type: "string" as const, description: "Optional section heading to target" },
      },
      required: ["pageName", "content"],
    },
  },
  {
    type: "function" as const,
    name: "lint_wiki",
    description: "Run a health check on the StarCARD architecture wiki.",
    parameters: { type: "object" as const, properties: {} },
  },
  {
    type: "function" as const,
    name: "generate_diagram",
    description: "Generate a Mermaid diagram from a text description.",
    parameters: {
      type: "object" as const,
      properties: {
        description: { type: "string" as const, description: "What diagram to generate" },
        diagramType: { type: "string" as const, description: "Optional Mermaid diagram type hint" },
      },
      required: ["description"],
    },
  },
  {
    type: "function" as const,
    name: "generate_file",
    description: "Generate a downloadable file.",
    parameters: {
      type: "object" as const,
      properties: {
        type: { type: "string" as const, enum: ["mermaid_svg", "document", "code"], description: "Type of file" },
        content: { type: "string" as const, description: "The content of the file" },
        fileName: { type: "string" as const, description: "Optional filename" },
        title: { type: "string" as const, description: "A short title" },
      },
      required: ["type", "content"],
    },
  },
  {
    type: "function" as const,
    name: "search_obsidian_vault",
    description: "Search the Obsidian vault for project documentation.",
    parameters: {
      type: "object" as const,
      properties: {
        query: { type: "string" as const, description: "Search terms" },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "read_obsidian_note",
    description: "Read a specific note from the Obsidian vault by its path.",
    parameters: {
      type: "object" as const,
      properties: {
        notePath: { type: "string" as const, description: "Path to the note" },
      },
      required: ["notePath"],
    },
  },
  ...voiceOrchestratorToolDefinitions,
]

// ── Tool Execution ─────────────────────────────────────────────
