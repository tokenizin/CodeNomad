import { For, Index, Show, createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { Loader2 } from "lucide-solid"
import type { MonitorStep } from "@codenomad/api-types"
import { serverApi } from "../../lib/api-client"
import { useI18n } from "../../lib/i18n"
import type { MonitorState } from "../../lib/monitor-overview"
import { selectedConversationId, threadMessages, threadReads } from "../../stores/channel-monitor"
import { getToolName } from "../tool-call/utils"
import { formatDuration, formatMonitorTime } from "./monitor-labels"

export interface OpenStep {
  messageId: string
  stepId: string
  tool: string
}

const STATE_OF: Record<MonitorStep["status"], MonitorState> = { pending: "quiet", running: "working", completed: "quiet", error: "stuck" }

/** State of a step and how long it took, counting while it runs. */
function StepFacts(props: { step: MonitorStep }) {
  const { t } = useI18n()
  const [now, setNow] = createSignal(Date.now())
  createEffect(() => {
    if (props.step.status !== "running") return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })
  const duration = () => formatDuration(props.step.startedAt, props.step.status === "running" ? now() : props.step.endedAt)
  return (
    <span class="monitor-step-facts">
      {t(`toolCall.status.${props.step.status}`)}
      <Show when={duration()}> · {duration()}</Show>
    </span>
  )
}

function StepRow(props: { step: MonitorStep; expanded?: boolean; onOpen: () => void }) {
  const state = () => STATE_OF[props.step.status]
  return (
    <button type="button" class="monitor-step" data-state={state()} data-testid="monitor-step" aria-expanded={props.expanded} onClick={() => props.onOpen()}>
      <span class="monitor-cell" data-state={state()} aria-hidden="true" />
      <strong>{getToolName(props.step.tool)}</strong>
      <span class="monitor-step-title">{props.step.title}</span>
      <StepFacts step={props.step} />
    </button>
  )
}

/** The tool calls of one message. Without `onOpen`, a step opens in place. */
export function MonitorSteps(props: { messageId: string; steps: MonitorStep[]; onOpen?: (step: OpenStep) => void }) {
  const [expanded, setExpanded] = createSignal<string | null>(null)
  const refOf = (step: MonitorStep): OpenStep => ({ messageId: props.messageId, stepId: step.id, tool: step.tool })
  return (
    <Index each={props.steps}>
      {(step) => (
        <>
          <StepRow
            step={step()}
            expanded={props.onOpen ? undefined : expanded() === step().id}
            onOpen={() => (props.onOpen ? props.onOpen(refOf(step())) : setExpanded((id) => (id === step().id ? null : step().id)))}
          />
          <Show when={!props.onOpen && expanded() === step().id}>
            <MonitorStepDetail conversationId={selectedConversationId() ?? ""} step={refOf(step())} />
          </Show>
        </>
      )}
    </Index>
  )
}

/** What the open session is doing right now, above a transcript that may be long. */
export function StepsNow(props: { onOpen: (step: OpenStep) => void }) {
  const { t } = useI18n()
  const running = createMemo(() =>
    threadMessages().flatMap((message) =>
      (message.steps ?? []).filter((step) => step.status === "running").map((step) => ({ step, messageId: message.id })),
    ),
  )
  return (
    <Show when={running().length > 0}>
      <div data-testid="steps-now">
        <h3 class="monitor-group-name">{t("monitor.steps.now")}</h3>
        <Index each={running()}>
          {(row) => <StepRow step={row().step} onOpen={() => props.onOpen({ messageId: row().messageId, stepId: row().step.id, tool: row().step.tool })} />}
        </Index>
      </div>
    </Show>
  )
}

/** One tool call in full, read when shown and again while it runs. */
export function MonitorStepDetail(props: {
  conversationId: string
  step: OpenStep
  canOpen?: (conversationId: string) => boolean
  onOpenConversation?: (conversationId: string) => void
}) {
  const { t } = useI18n()
  const listed = createMemo(() =>
    threadMessages().find((message) => message.id === props.step.messageId)?.steps?.find((step) => step.id === props.step.stepId),
  )
  /** Changes when there may be something new: a finished step stays as it is. */
  const version = createMemo(() => {
    const status = listed()?.status ?? ""
    return status === "running" || status === "pending" ? `${status} ${threadReads()}` : status
  })
  const [payload] = createResource(
    () => ({ id: props.conversationId, message: props.step.messageId, step: props.step.stepId, version: version() }),
    ({ id, message, step }) => serverApi.fetchMonitorStep(id, message, step).catch(() => null),
  )
  const agent = () => payload.latest?.step.conversationId

  return (
    <div class="monitor-step-detail" data-testid="monitor-step-detail">
      <Show when={payload.loading && !payload.latest}>
        <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
      </Show>
      <Show when={!payload.loading && !payload.latest}>
        <p class="monitor-muted">{t("monitor.steps.gone")}</p>
      </Show>
      <Show when={payload.latest}>
        {(shown) => (
          <>
            <p class="monitor-muted">
              <StepFacts step={shown().step} />
              <Show when={formatMonitorTime(shown().step.startedAt)}> · {formatMonitorTime(shown().step.startedAt)}</Show>
            </p>
            <Show when={shown().step.title}>
              <p class="text-sm break-words">{shown().step.title}</p>
            </Show>
            <Show when={agent() && props.canOpen?.(agent()!)}>
              <button type="button" class="monitor-chip monitor-touch" onClick={() => props.onOpenConversation?.(agent()!)}>
                {t("monitor.steps.openAgent")}
              </button>
            </Show>
            <Show when={shown().truncated}>
              <p class="monitor-muted">{t("monitor.steps.truncated")}</p>
            </Show>
            <For each={(["input", "output"] as const).filter((part) => part === "output" || shown().input)}>
              {(part) => (
                <div>
                  <h3 class="monitor-group-name">{t(`toolCall.io.${part}`)}</h3>
                  <Show when={shown()[part]} fallback={<p class="monitor-muted">{t("monitor.steps.noOutput")}</p>}>
                    <pre class="monitor-request-text monitor-step-text" tabIndex={0}>{shown()[part]}</pre>
                  </Show>
                </div>
              )}
            </For>
          </>
        )}
      </Show>
    </div>
  )
}
