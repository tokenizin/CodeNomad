import { Show, createResource, createSignal } from "solid-js"
import { Loader2 } from "lucide-solid"
import { serverApi, type MonitorAnswer } from "../../lib/api-client"
import { useI18n } from "../../lib/i18n"
import { answerRequest } from "../../stores/channel-monitor"
import type { PermissionRequest } from "../../types/permission"
import { getPermissionAlways, getPermissionCommand } from "../../types/permission"
import type { QuestionRequest } from "../../types/question"
import { PermissionToolBlock } from "../tool-call/permission-block"
import { QuestionToolBlock } from "../tool-call/question-block"

/** One request an agent is waiting on, read when shown, with the same controls as in the session. */
export function MonitorRequestCard(props: { id: string }) {
  const { t } = useI18n()
  const [payload] = createResource(() => props.id, (id) => serverApi.fetchMonitorRequest(id).catch(() => null))
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [drafts, setDrafts] = createSignal<Record<string, string[][]>>({})

  const permission = () => (payload()?.kind === "permission" ? (payload()?.request as unknown as PermissionRequest) : undefined)
  const question = () => (payload()?.kind === "question" ? (payload()?.request as unknown as QuestionRequest) : undefined)

  const send = async (answer: MonitorAnswer, failure: string) => {
    if (submitting()) return
    setSubmitting(true)
    setError(null)
    try {
      await answerRequest(props.id, answer)
    } catch {
      setError(failure)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div class="monitor-request" data-testid="monitor-request">
      <Show when={payload.loading}>
        <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
      </Show>
      <Show when={!payload.loading && !payload()}>
        <p class="monitor-muted">{t("monitor.request.gone")}</p>
      </Show>
      <Show when={permission()}>
        {(asked) => (
          <>
            <Show when={getPermissionCommand(asked())}>{(command) => <pre class="monitor-request-text">{command()}</pre>}</Show>
            <PermissionToolBlock
              permission={permission}
              active={() => true}
              submitting={submitting}
              error={error}
              shortcuts={false}
              fallbackSessionId={() => ""}
              renderDiff={(diff) => <pre class="monitor-request-text">{diff.diffText}</pre>}
              onRespond={(_permission, _sessionId, reply, message) =>
                send({ reply, ...(message ? { message } : {}) }, t("toolCall.permission.errors.unableToUpdate"))
              }
            />
            <Show when={getPermissionAlways(asked()).length > 0}>
              <p class="monitor-muted mt-1 break-words">
                {t("monitor.request.always", { patterns: getPermissionAlways(asked()).join(", ") })}
              </p>
            </Show>
          </>
        )}
      </Show>
      <QuestionToolBlock
        toolName={() => ""}
        toolState={() => undefined}
        toolCallId={() => props.id}
        request={question}
        active={() => true}
        submitting={submitting}
        error={error}
        shortcuts={false}
        draftAnswers={drafts}
        setDraftAnswers={setDrafts}
        onSubmit={() => send({ answers: drafts()[question()?.id ?? ""] ?? [] }, t("toolCall.question.errors.unableToReply"))}
        onDismiss={() => send({ dismissed: true }, t("toolCall.question.errors.unableToDismiss"))}
      />
    </div>
  )
}
