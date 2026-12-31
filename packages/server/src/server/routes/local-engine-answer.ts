import fs from "fs"
import path from "path"
import type { LocalEngineStore } from "../../local-engine/store.js"
import { pendingAsks } from "../../local-engine/pending-asks.js"
import { activeRuns, controlDirs } from "./local-engine-process.js"

/** What a waiting agent reads: the reply to a permission, the answers to a question, or its dismissal. */
export type AskAnswer = { reply: "once" | "always" | "reject" } | { answers: string[][] } | { dismissed: true }

/** The control directory of the run a session belongs to: its own, or that of the nearest ancestor that is going. */
export function runControlDir(store: Pick<LocalEngineStore, "getSession">, sessionId: string): string | undefined {
  let id: string | undefined = sessionId
  for (let depth = 0; id && depth < 16; depth += 1) {
    const dir = controlDirs.get(id)
    if (dir && activeRuns.has(id)) return dir
    id = store.getSession(id)?.parentId
  }
  return undefined
}

/** Puts the user's answer where the waiting agent looks. False when no run of the session is going. */
export function answerLocalAsk(
  store: Pick<LocalEngineStore, "getSession">,
  sessionKey: string,
  requestId: string,
  answer: AskAnswer,
): boolean {
  const dir = runControlDir(store, sessionKey)
  if (!dir) return false
  const target = path.join(dir, `answer-${requestId}.json`)
  const temp = `${target}.tmp`
  fs.writeFileSync(temp, JSON.stringify(answer))
  fs.renameSync(temp, target)
  pendingAsks.close(sessionKey, requestId)
  return true
}
