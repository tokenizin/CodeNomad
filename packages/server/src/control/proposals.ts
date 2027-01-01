/** Changes Mistro would make. It can only ask: each waits here until the owner says yes on the page. */
import { randomUUID } from "crypto"
import type { ProposalResult, ProposedStatus, StatusProposal } from "./types.js"

const MAX_WAITING = 20
export const PROPOSED_STATUSES: readonly ProposedStatus[] = ["queued", "in_progress", "blocked", "review", "completed", "cancelled"]

export interface ProposalDeps {
  /** The state a task is in now, or null when it is gone. */
  statusOf: (taskId: string) => Promise<string | null>
  apply: (taskId: string, to: ProposedStatus, from: string, reason: string) => void
}

export class Proposals {
  private readonly waiting = new Map<string, StatusProposal>()

  constructor(private readonly deps: ProposalDeps) {}

  list(): StatusProposal[] {
    return [...this.waiting.values()]
  }

  add(changes: StatusProposal["changes"], reason: string): StatusProposal {
    // Asked again, the newer question counts.
    const same = (other: StatusProposal) => other.changes.map((change) => change.taskId).sort().join() === changes.map((change) => change.taskId).sort().join()
    for (const other of this.list()) if (same(other)) this.waiting.delete(other.id)
    const proposal = { id: randomUUID(), changes, reason: reason.slice(0, 500), at: new Date().toISOString() }
    this.waiting.set(proposal.id, proposal)
    if (this.waiting.size > MAX_WAITING) this.waiting.delete(this.waiting.keys().next().value!)
    return proposal
  }

  /** Null when it was answered already. */
  async answer(id: string, approve: boolean): Promise<{ proposal: StatusProposal; result: ProposalResult } | null> {
    const proposal = this.waiting.get(id)
    if (!proposal) return null
    this.waiting.delete(id)
    const failed: ProposalResult["failed"] = []
    for (const { taskId, title, from, to } of approve ? proposal.changes : []) {
      const now = await this.deps.statusOf(taskId)
      // The owner agreed to a change from what they saw.
      if (now !== from) {
        failed.push({ title, reason: now === null ? "missing" : "changed" })
        continue
      }
      try {
        this.deps.apply(taskId, to, from, proposal.reason)
      } catch {
        failed.push({ title, reason: "error" })
      }
    }
    return { proposal, result: { failed } }
  }
}
