/** Files a session changed, read from its tool calls. */
const EDITING = new Set(["edit", "write", "multiedit", "patch", "apply_patch"])

export function editedByTool(tool: string | undefined, input: Record<string, unknown> | undefined): string[] {
  if (!tool || !input || !EDITING.has(tool.toLowerCase())) return []
  const file = input.filePath ?? input.file_path ?? input.path
  if (typeof file === "string" && file) return [file]
  const patch = input.patchText ?? input.patch
  if (typeof patch !== "string") return []
  return [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((match) => match[1]!.trim())
}
