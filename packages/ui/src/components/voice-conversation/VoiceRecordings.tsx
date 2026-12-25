import { For, Show, createSignal, onCleanup } from "solid-js"
import { Popover } from "@kobalte/core/popover"
import { AudioLines, Loader2, Play, Trash2 } from "lucide-solid"
import { formatClock } from "../../lib/formatters"
import { useI18n } from "../../lib/i18n"
import { showToastNotification } from "../../lib/notifications"
import { showConfirmDialog } from "../../stores/alerts"
import { voiceConversationStore } from "./store"
import type { SessionRecording } from "./types"

/** Plays from the start. Recordings do not say how long they are, which the browser finds out by seeking to the end. */
function playFromStart(audio: HTMLAudioElement) {
  const play = () => void audio.play().catch(() => {})
  if (Number.isFinite(audio.duration)) return play()
  audio.addEventListener("seeked", () => {
    audio.currentTime = 0
    play()
  }, { once: true })
  audio.currentTime = Number.MAX_SAFE_INTEGER
}

/** Button with a list of the session's voice recordings; absent during a conversation, which would record the playback. */
export function VoiceRecordings(props: { sessionId: string }) {
  const { t, locale } = useI18n()
  const [open, setOpen] = createSignal(false)
  const [loading, setLoading] = createSignal<string | null>(null)
  const [playing, setPlaying] = createSignal<{ id: string; url: string } | null>(null)
  let request: AbortController | null = null

  const recordings = () => voiceConversationStore.recordings().filter((recording) => recording.sessionId === props.sessionId)
  const visible = () => recordings().length > 0 && ["idle", "error"].includes(voiceConversationStore.state())
  const when = (recording: SessionRecording) =>
    new Date(recording.createdAt).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" })

  function stop() {
    request?.abort()
    request = null
    setLoading(null)
    const current = playing()
    setPlaying(null)
    if (current) URL.revokeObjectURL(current.url)
  }

  async function play(recording: SessionRecording) {
    stop()
    const mine = request = new AbortController()
    setLoading(recording.id)
    try {
      const response = await fetch(recording.blobUrl, { signal: mine.signal })
      if (!response.ok) throw new Error(`Recording not available: ${response.status}`)
      const audio = await response.blob()
      if (request === mine) setPlaying({ id: recording.id, url: URL.createObjectURL(audio) })
    } catch {
      if (request === mine) reportFailure()
    } finally {
      if (request === mine) setLoading(null)
    }
  }

  async function remove(recording: SessionRecording) {
    const confirmed = await showConfirmDialog(t("voiceRecordings.delete.message", { date: when(recording) }), {
      title: t("voiceRecordings.delete.title"),
      confirmLabel: t("voiceRecordings.delete.confirm"),
      variant: "warning",
    })
    // The confirmation has closed the list
    setOpen(true)
    if (!confirmed) return
    try {
      const response = await fetch(`/api/tokidapp/recordings/${encodeURIComponent(recording.id)}`, { method: "DELETE" })
      // 404: already deleted, for example in another tab
      if (!response.ok && response.status !== 404) throw new Error(`Not deleted: ${response.status}`)
      if (playing()?.id === recording.id || loading() === recording.id) stop()
      voiceConversationStore.removeRecording(recording.id)
      if (recordings().length === 0) setOpen(false)
    } catch {
      showToastNotification({ message: t("voiceRecordings.error.delete"), variant: "error" })
    }
  }

  function reportFailure() {
    stop()
    showToastNotification({ message: t("voiceRecordings.error.play"), variant: "error" })
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) stop()
  }

  onCleanup(stop)

  return (
    <Show when={visible()}>
      <Popover open={open()} onOpenChange={handleOpenChange} placement="top-end" gutter={6}>
        <Popover.Trigger
          class="voice-recordings-trigger"
          aria-label={t("voiceRecordings.title")}
          title={t("voiceRecordings.title")}
        >
          <AudioLines class="h-4 w-4" aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content class="voice-recordings-popover">
            <Popover.Title class="voice-recordings-title">{t("voiceRecordings.title")}</Popover.Title>
            <Popover.Description class="voice-recordings-expiry">{t("voiceRecordings.expiry")}</Popover.Description>
            <ul class="voice-recordings-list">
              <For each={recordings()}>
                {(recording) => (
                  <li class="voice-recordings-item">
                    <div class="voice-recordings-row">
                      <button
                        type="button"
                        class="voice-recordings-play"
                        aria-label={t("voiceRecordings.play", { date: when(recording) })}
                        onClick={() => void play(recording)}
                      >
                        <Show when={loading() === recording.id} fallback={<Play class="h-4 w-4" aria-hidden="true" />}>
                          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                        </Show>
                        <span>{when(recording)}</span>
                        <Show when={recording.durationMs}>
                          {(durationMs) => <span class="voice-recordings-length">{formatClock(durationMs())}</span>}
                        </Show>
                      </button>
                      <button
                        type="button"
                        class="voice-recordings-delete"
                        aria-label={t("voiceRecordings.delete.label", { date: when(recording) })}
                        title={t("voiceRecordings.delete.title")}
                        onClick={() => void remove(recording)}
                      >
                        <Trash2 class="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <Show when={playing()?.id === recording.id && playing()}>
                      {(current) => (
                        <audio
                          class="voice-recordings-audio"
                          controls
                          src={current().url}
                          onLoadedMetadata={(event) => playFromStart(event.currentTarget)}
                          onError={reportFailure}
                        />
                      )}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover>
    </Show>
  )
}
