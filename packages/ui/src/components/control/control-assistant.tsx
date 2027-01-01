import { For, Show, createEffect, createSignal, on } from "solid-js"
import { Loader2, Send } from "lucide-solid"
import type { StatusProposal } from "@codenomad/api-types"
import { useI18n } from "../../lib/i18n"
import { preferences } from "../../stores/preferences"
import { answerProposal, askMistro, forgetMistro, mistro, type AskFailure } from "../../stores/mistro"
import { VoiceConversationButton } from "../voice-conversation/VoiceConversationButton"
import { useVoiceConversation } from "../voice-conversation/useVoiceConversation"

const QUESTIONS = ["control.mistro.ask.now", "control.mistro.ask.risk", "control.mistro.ask.next"] as const

/** The conversation with Mistro, typed or spoken, and the changes it asks to make. */
export function ControlAssistant() {
  const { t } = useI18n()
  let list: HTMLDivElement | undefined
  const [draft, setDraft] = createSignal("")
  const [failure, setFailure] = createSignal<AskFailure | null>(null)
  // Not recorded: it belongs to no session.
  const voice = useVoiceConversation({ instanceId: "mistro", role: "mistro", voice: () => preferences().conversationVoice })
  const busy = () => mistro()?.busy ?? false
  const turns = () => mistro()?.turns ?? []

  const ask = async (text: string) => {
    if (!text.trim() || busy()) return
    setFailure(null)
    setDraft("")
    const failed = await askMistro(text.trim())
    setFailure(failed)
    // Nothing typed is lost when nobody answered.
    if (failed && !draft()) setDraft(text)
  }
  createEffect(on(() => [turns().length, busy()], () => list?.scrollTo({ top: list.scrollHeight })))

  return (
    <section class="mistro" aria-label={t("control.mistro.title")} data-testid="mistro">
      <div class="mistro-head">
        <h2 class="control-side-title">{t("control.mistro.title")}</h2>
        <Show when={turns().length > 0}>
          <button type="button" class="control-link" onClick={() => void forgetMistro()}>{t("control.mistro.forget")}</button>
        </Show>
      </div>
      <Show
        when={turns().length > 0}
        fallback={
          <div class="mistro-questions">
            <For each={QUESTIONS}>{(key) => <button type="button" class="monitor-chip" disabled={busy()} onClick={() => void ask(t(key))}>{t(key)}</button>}</For>
          </div>
        }
      >
        <div ref={list} class="mistro-turns" role="log" aria-label={t("control.mistro.title")} tabindex="0">
          <For each={turns()}>
            {(turn) => (
              <p class="mistro-turn" data-role={turn.role}>
                <span class="sr-only">{t(turn.role === "owner" ? "control.mistro.you" : "control.mistro.title")}: </span>
                {turn.text}
              </p>
            )}
          </For>
        </div>
      </Show>
      <Show when={busy()}>
        <p class="monitor-muted" role="status"><Loader2 class="inline-block h-3 w-3 animate-spin" aria-hidden="true" /> {t("control.mistro.thinking")}</p>
      </Show>
      <Show when={failure()}>{(kind) => <p class="mistro-failure" role="alert">{t(`control.mistro.failure.${kind()}` as never)}</p>}</Show>
      <For each={(mistro()?.proposals ?? []).map((proposal) => proposal.id)}>
        {(id) => <Show when={mistro()?.proposals.find((proposal) => proposal.id === id)}>{(proposal) => <ProposalCard proposal={proposal()} />}</Show>}
      </For>
      <NotChanged />
      <form
        class="mistro-form"
        onSubmit={(event) => {
          event.preventDefault()
          void ask(draft())
        }}
      >
        <input type="text" class="mistro-input" maxlength="4000" value={draft()} onInput={(event) => setDraft(event.currentTarget.value)} placeholder={t("control.mistro.placeholder")} aria-label={t("control.mistro.placeholder")} />
        <button type="submit" class="monitor-back mistro-send" disabled={busy() || !draft().trim()} aria-label={t("control.mistro.send")}><Send class="h-4 w-4" aria-hidden="true" /></button>
        <VoiceConversationButton
          instanceId="mistro"
          onStart={() => void voice.startConversation()}
          onPause={voice.pauseConversation}
          onResume={voice.resumeConversation}
          onStop={() => void voice.stopConversation()}
        />
      </form>
    </section>
  )
}

const [notChanged, setNotChanged] = createSignal<Array<{ title: string; reason: string }>>([])

function NotChanged() {
  const { t } = useI18n()
  return <For each={notChanged()}>{(entry) => <p class="mistro-failure" role="alert">{t(`control.proposal.failed.${entry.reason}` as never, { title: entry.title })}</p>}</For>
}

/** What would change, to be read before it is approved. */
function ProposalCard(props: { proposal: StatusProposal }) {
  const { t } = useI18n()
  const [answering, setAnswering] = createSignal(false)
  const status = (value: string) => t(`control.status.${value}` as never)
  const answer = async (approve: boolean) => {
    setAnswering(true)
    setNotChanged(await answerProposal(props.proposal.id, approve))
    setAnswering(false)
  }
  return (
    <div class="mistro-proposal" role="group" aria-label={t("control.proposal.title")} data-testid="mistro-proposal">
      <strong>{t("control.proposal.title")}</strong>
      <ul>
        <For each={props.proposal.changes}>{(change) => <li>{change.title}: {status(change.from)} → <strong>{status(change.to)}</strong></li>}</For>
      </ul>
      <Show when={props.proposal.reason}><p class="monitor-muted">{props.proposal.reason}</p></Show>
      <div class="mistro-answers">
        <button type="button" class="button-primary text-xs monitor-touch" disabled={answering()} onClick={() => void answer(true)}>{t("control.proposal.approve")}</button>
        <button type="button" class="button-secondary text-xs monitor-touch" disabled={answering()} onClick={() => void answer(false)}>{t("control.proposal.refuse")}</button>
      </div>
    </div>
  )
}
