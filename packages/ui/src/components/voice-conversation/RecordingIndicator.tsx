import { Show } from "solid-js"
import { formatClock } from "../../lib/formatters"
import { useI18n } from "../../lib/i18n"
import { voiceConversationStore } from "./store"

/** Shown for as long as a voice conversation is being recorded, with the time recorded so far. */
export function RecordingIndicator() {
  const { t } = useI18n()
  const paused = () => voiceConversationStore.state() === "paused" || voiceConversationStore.state() === "error"
  const label = () => t(paused() ? "voiceRecordings.indicator.paused" : "voiceRecordings.indicator.recording")

  return (
    <Show when={voiceConversationStore.isRecording()}>
      <span class="voice-recording-indicator" data-paused={paused()} title={label()}>
        {/* The time is left out of what is announced, or it would be read out every second */}
        <span class="sr-only" role="status">{label()}</span>
        <span class="voice-recording-dot" aria-hidden="true" />
        <span aria-hidden="true">{formatClock(voiceConversationStore.recordingDuration() * 1000)}</span>
      </span>
    </Show>
  )
}
