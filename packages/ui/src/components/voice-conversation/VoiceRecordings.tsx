import { For, Show, createSignal, onCleanup } from "solid-js"
import { Popover } from "@kobalte/core/popover"
import { AudioLines, Loader2, Play } from "lucide-solid"
import { formatClock } from "../../lib/formatters"
import { useI18n } from "../../lib/i18n"
import { showToastNotification } from "../../lib/notifications"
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
            <ul class="voice-recordings-list">
              <For each={recordings()}>
                {(recording) => (
                  <li class="voice-recordings-item">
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
