import type { OrnithSession } from "./ornith-realtime-state"
import { STARGUARD_BASE, WORKSPACE_ROOT } from "./ornith-realtime-config"
import { executeTool } from "./openai-realtime"

/** Map Ornith tool definition names → openai-realtime executeTool case names. */
const ORNITH_TOOL_ALIASES: Record<string, string> = {
  check_a11y_scan: "check_a11y",
  run_type_check: "run_typecheck",
  git_branch_action: "git_branch",
  generate_mermaid_diagram: "generate_diagram",
  google_search: "web_search",
  update_wiki_from_session: "session_summary",
  compile_to_wiki: "compile_wiki",
  get_wiki_health: "wiki_health",
  suggest_repair_links: "suggest_repairs",
  write_wiki: "write_to_wiki",
  voice_ask_user_pick_one: "ask_user_pick_one",
  voice_ask_user_confirm: "ask_user_confirm",
  read_file_content: "read_file",
}

export async function runOrnithTool(
  name: string,
  args: string,
  session: OrnithSession,
): Promise<string> {
  if (name === "wait_for_user") return "OK"
  if (name === "get_architecture_digest") {
    // Not yet in shared executeTool — return a clear stub rather than "Unknown tool".
    return "Architecture digest is not available on the Ornith engine yet."
  }
  const toolName = ORNITH_TOOL_ALIASES[name] ?? name
  return executeTool(toolName, args, {
    workspaceRoot: WORKSPACE_ROOT,
    starguardBase: STARGUARD_BASE,
    sessionId: session.sessionId,
    sendFn: session.sendToClient,
  })
}

// ── Session Management ──────────────────────────────────────
