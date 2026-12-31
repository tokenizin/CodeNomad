import { For, Show, createEffect, createMemo, on } from "solid-js"
import { Loader2 } from "lucide-solid"
import { useI18n } from "../../lib/i18n"
import { readThread, selectedConversationId, snapshot, threadLoading, threadMessages } from "../../stores/channel-monitor"
import { formatMonitorTime } from "./monitor-labels"
import { MonitorSteps, type OpenStep } from "./monitor-steps"
import { MonitorRequestCard } from "./monitor-request-card"

/** The selected conversation: what it is waiting for, then its messages, which follow it as it moves on. */
export function MonitorTranscript(props: { /** For a page that already names the conversation. */ hideTitle?: boolean; onOpenStep?: (step: OpenStep) => void }) {
  const { t } = useI18n()
  const selected = createMemo(() => snapshot()?.conversations.find((row) => row.id === selectedConversationId()) ?? null)
  /** Ids, so an update does not redraw a card someone is filling in. */
  const requestIds = createMemo(() =>
    (snapshot()?.inbox ?? []).filter((item) => item.conversationId === selectedConversationId()).map((item) => item.id),
  )

  const version = createMemo(() => `${selected()?.updatedAt ?? ""} ${selected()?.status ?? ""}`)
  createEffect(
    on([selectedConversationId, version], ([id, now], previous) => {
      if (id && previous && previous[0] === id && previous[1] !== now) void readThread(id)
    }),
  )

  return (
    <>
      <For each={requestIds()}>{(id) => <MonitorRequestCard id={id} />}</For>
      <Show when={selected()} fallback={<Show when={requestIds().length === 0}><p class="monitor-muted">{t(props.hideTitle ? "monitor.request.gone" : "monitor.pickConversation")}</p></Show>}>
        <Show when={!props.hideTitle}>
          <p class="text-sm font-medium mb-2 break-words">{selected()?.title}</p>
        </Show>
        <Show when={threadLoading()}>
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
        </Show>
        <div class="monitor-transcript">
          <Show when={!threadLoading() && threadMessages().length === 0}>
            <p class="monitor-muted">{t("monitor.emptyThread")}</p>
          </Show>
          <For each={threadMessages()}>
            {(message) => (
              <div class="monitor-message-row" data-role={message.role}>
                <p class="monitor-muted">
                  {message.role}
                  <Show when={formatMonitorTime(message.at)}> · {formatMonitorTime(message.at)}</Show>
                </p>
                <Show when={message.content.trim()}>
                  <p class="text-sm whitespace-pre-wrap break-words">{message.content}</p>
                </Show>
                <MonitorSteps messageId={message.id} steps={message.steps ?? []} onOpen={props.onOpenStep} />
              </div>
            )}
          </For>
        </div>
      </Show>
    </>
  )
}
