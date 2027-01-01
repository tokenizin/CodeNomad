import { createSignal } from "solid-js"
import type { MistroState, ProposalResult } from "@codenomad/api-types"
import { serverApi } from "../lib/api-client"
import { getLogger } from "../lib/logger"
import { loadWorkMap } from "./control"

const log = getLogger("channel-monitor")
const [mistro, setMistro] = createSignal<MistroState | null>(null)

export type AskFailure = "no_model" | "busy" | "error"
export type GoalFailure = "no_model" | "nothing" | "error"
const kindOf = (error: unknown) => (["no_model", "busy"] as const).find((kind) => error instanceof Error && error.message.includes(kind)) ?? "error"

async function loadMistro() {
  try {
    setMistro(await serverApi.fetchMistro())
  } catch (error) {
    log.warn("Failed to load the conversation with Mistro", error)
  }
}

/** Null when it was answered. The turns arrive by themselves, as the server tells of every one. */
async function askMistro(text: string): Promise<AskFailure | null> {
  setMistro((before) => ({ turns: before?.turns ?? [], proposals: before?.proposals ?? [], busy: true }))
  try {
    setMistro(await serverApi.askMistro(text))
    return null
  } catch (error) {
    log.warn("Mistro did not answer", error)
    await loadMistro()
    return kindOf(error)
  }
}

async function forgetMistro() {
  setMistro(await serverApi.forgetMistro().catch(() => mistro()))
}

/** What could not be changed, and why. */
async function answerProposal(id: string, approve: boolean): Promise<ProposalResult["failed"]> {
  try {
    const { failed } = await serverApi.answerProposal(id, approve)
    await Promise.all([loadMistro(), loadWorkMap()])
    return failed
  } catch (error) {
    log.warn("Failed to answer a proposal", error)
    await loadMistro()
    return [{ title: "", reason: "error" }]
  }
}

async function checkGoal(id: string, locale: string): Promise<GoalFailure | null> {
  try {
    const { goal } = await serverApi.checkGoal(id, locale)
    if (!goal) return "nothing"
    await loadWorkMap()
    return null
  } catch (error) {
    log.warn("Failed to check work against its goal", error)
    return kindOf(error) === "no_model" ? "no_model" : "error"
  }
}

export { answerProposal, askMistro, checkGoal, forgetMistro, loadMistro, mistro }
