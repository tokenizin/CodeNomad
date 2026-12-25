import { showConfirmDialog } from "../../stores/alerts"

const STORAGE_KEY = "codenomad:voice-recording-notice"

function wasAccepted(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "accepted"
  } catch {
    return false
  }
}

/**
 * Says that conversations are recorded before the first one in this browser: phones do not show the button's
 * tooltip. Resolves to whether to go on; asks again next time after a no.
 */
export async function acceptRecordingNotice(t: (key: string) => string): Promise<boolean> {
  if (wasAccepted()) return true
  const accepted = await showConfirmDialog(t("voiceRecordings.notice.message"), {
    title: t("voiceRecordings.notice.title"),
    confirmLabel: t("voiceRecordings.notice.confirm"),
  })
  if (accepted) {
    try {
      window.localStorage.setItem(STORAGE_KEY, "accepted")
    } catch {
      // Storage is blocked: it is asked again next time
    }
  }
  return accepted
}
