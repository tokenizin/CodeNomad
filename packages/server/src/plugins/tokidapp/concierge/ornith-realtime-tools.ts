import { voiceOrchestratorToolDefinitions } from "./voice-orchestrator-tools"

export const tools = [
  {
    type: "function",
    name: "wait_for_user",
    description: "Call when audio is silence, background noise, or speech not addressed to you. Ends the turn without a spoken reply.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "parse_commands",
    description: "Parse user input for commands, @agent mentions, [A→B: directives], pipeline syntax (A|B|C), and #tags. Returns structured interpretations you can act on. Call this FIRST when the user uses /commands, @mentions, [brackets], pipes, or any structured syntax. Do NOT guess what a command means — let this tool tell you.",
    parameters: {
      type: "object",
      properties: {
        input: { type: "string", description: "The full raw user input text to parse for commands" },
      },
      required: ["input"],
    },
  },
  {
    type: "function",
    name: "investigate_codebase",
    description: "Search the codebase by filename or identifier. Use this when you need specific import paths, class names, function names, or TypeScript types — NOT for conceptual questions (use query_knowledge_base instead). Extract 2-5 precise search terms from the user's question; do NOT pass the full user message.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "2-5 specific keywords or identifiers (e.g. 'RevenuePool DynamicSplitter' — NOT the full user message)" },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "query_knowledge_base",
    description: "Query the StarCARD architecture knowledge base for entities (contracts, chains, venues, tokens, actors, diagrams). Use this to look up ecosystem architecture instead of grep-searching code.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text search (name, description, or keyword)" },
        domain: { type: "string", description: "Filter by domain: SYSTEM_ARCHITECTURE, MULTI_CHAIN, FINANCIAL_MODEL, GOVERNANCE, SMART_CONTRACT, IMPLEMENTATION_TIMELINE, RWA, SYSTEM_STATE, COMPLIANCE" },
        category: { type: "string", description: "Filter by category: CONTRACT, CHAIN, VENUE, TOKEN, INFRASTRUCTURE, ACTOR, TREASURY, BRIDGE, COMPLIANCE, ORGANIZATION, FLOW, DOCUMENT, METRIC" },
      },
    },
  },
  {
    type: "function",
    name: "query_chat_knowledge_base",
    description: "Query the chat-derived knowledge base for facts, links, and conversations extracted from WhatsApp/TokiDAPP chats.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free-text semantic search query" },
        collection: { type: "string", description: "Optional collection name to narrow the search" },
        topK: { type: "number", description: "Maximum number of results (default 8)" },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "get_sepolia_deployments",
    description: "Get all known Sepolia testnet contract addresses for the StarCARD ecosystem (DynamicSplitter, StarBridge, STARX token, etc.).",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "run_tests",
    description: "Run the test suite and return pass/fail results with duration.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "git_status",
    description: "Check current git branch, uncommitted changes, and recent commits.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "generate_feature",
    description: "Create new pages, components, or API routes. Specify the type and name.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Description of what to generate" },
      },
      required: ["prompt"],
    },
  },
  {
    type: "function",
    name: "git_commit_push",
    description: "Commit all staged changes and push to the current branch on the remote.",
    parameters: {
      type: "object",
      properties: {
        commitMsg: { type: "string", description: "Commit message describing the changes" },
      },
      required: ["commitMsg"],
    },
  },
  {
    type: "function",
    name: "trigger_deploy",
    description: "Trigger a Vercel deployment via the configured deploy hook URL.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "check_deploy_status",
    description: "Check the latest Vercel deployment status.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "spawn_agent",
    description: "Spawn an OpenCode/OpenCoder/OpenAgent workspace for autonomous task execution.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Description of the agent's task and desired output" },
        context: { type: "string", description: "Summarize what you've already discovered or decided so the spawned agent doesn't start from zero. Include key findings, file paths, git state, or decisions." },
      },
      required: ["prompt"],
    },
  },
  {
    type: "function",
    name: "schedule_task",
    description: "Create and schedule a task in the TokiDAPP task system.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Description of the task to schedule" },
      },
      required: ["prompt"],
    },
  },
  {
    type: "function",
    name: "list_tasks",
    description: "List all tasks, optionally filtered by status or keyword.",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", description: "Filter by status: active, completed, blocked" },
        keyword: { type: "string", description: "Filter by keyword in task name" },
      },
    },
  },
  {
    type: "function",
    name: "assign_task",
    description: "Assign a task to an agent.",
    parameters: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Task ID to assign" },
        agentId: { type: "string", description: "Agent ID to assign to" },
      },
      required: ["taskId", "agentId"],
    },
  },
  {
    type: "function",
    name: "rollback_deploy",
    description: "Rollback the last deployment.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "capture_git_diff",
    description: "Capture the current git diff for analysis.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "run_a11y_audit",
    description: "Run accessibility audit on the current page.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "check_a11y_scan",
    description: "Check accessibility scan results.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "check_color_contrast",
    description: "Check color contrast ratios for accessibility.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "read_file_content",
    description: "Read the content of a file.",
    parameters: {
      type: "object",
      properties: {
        filePath: { type: "string", description: "Path to the file to read" },
      },
      required: ["filePath"],
    },
  },
  {
    type: "function",
    name: "run_lint",
    description: "Run linting on the codebase.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "run_type_check",
    description: "Run TypeScript type checking.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "git_branch_action",
    description: "Perform git branch operations (create, switch, delete).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", description: "Action to perform: create, switch, delete" },
        branchName: { type: "string", description: "Name of the branch" },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "get_architecture_digest",
    description: "Get a digest of the architecture knowledge base.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "vision_analyze",
    description: "Analyze an image using vision capabilities.",
    parameters: {
      type: "object",
      properties: {
        imageUrl: { type: "string", description: "URL of the image to analyze" },
        prompt: { type: "string", description: "Prompt for analysis" },
      },
      required: ["imageUrl"],
    },
  },
  {
    type: "function",
    name: "generate_mermaid_diagram",
    description: "Generate a Mermaid diagram from a description.",
    parameters: {
      type: "object",
      properties: {
        description: { type: "string", description: "Description of the diagram to generate" },
      },
      required: ["description"],
    },
  },
  {
    type: "function",
    name: "generate_file",
    description: "Generate a file with specified content.",
    parameters: {
      type: "object",
      properties: {
        filePath: { type: "string", description: "Path to the file to generate" },
        content: { type: "string", description: "Content of the file" },
      },
      required: ["filePath", "content"],
    },
  },
  {
    type: "function",
    name: "google_search",
    description: "Search Google for information.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "read_wiki_page",
    description: "Read a page from the wiki.",
    parameters: {
      type: "object",
      properties: {
        pageName: { type: "string", description: "Name of the wiki page" },
      },
      required: ["pageName"],
    },
  },
  {
    type: "function",
    name: "search_wiki",
    description: "Search the wiki for content.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "search_obsidian_vault",
    description: "Search the Obsidian vault for notes.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "read_obsidian_note",
    description: "Read a note from the Obsidian vault.",
    parameters: {
      type: "object",
      properties: {
        notePath: { type: "string", description: "Path to the note" },
      },
      required: ["notePath"],
    },
  },
  {
    type: "function",
    name: "get_entity_connections",
    description: "Get connections for an entity in the knowledge graph.",
    parameters: {
      type: "object",
      properties: {
        entityId: { type: "string", description: "ID of the entity" },
      },
      required: ["entityId"],
    },
  },
  {
    type: "function",
    name: "write_wiki",
    description: "Write content to a wiki page.",
    parameters: {
      type: "object",
      properties: {
        pageName: { type: "string", description: "Name of the wiki page" },
        content: { type: "string", description: "Content to write" },
      },
      required: ["pageName", "content"],
    },
  },
  {
    type: "function",
    name: "lint_wiki",
    description: "Lint the wiki for issues.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "update_wiki_from_session",
    description: "Update wiki from the current session.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "compile_to_wiki",
    description: "Compile content to wiki format.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "get_wiki_health",
    description: "Check wiki health status.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "suggest_repair_links",
    description: "Suggest repairs for broken links in the wiki.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  ...voiceOrchestratorToolDefinitions,
]
