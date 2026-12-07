import { Dialog } from "@kobalte/core/dialog"
import { Show, createEffect, createSignal, type Component } from "solid-js"
import { Loader2 } from "lucide-solid"
import type { SideCar } from "@codenomad/api-types"
import { useI18n } from "../../lib/i18n"
import { serverApi } from "../../lib/api-client"

interface SideCarStartConfigDialogProps {
  /** The SideCar being edited; the dialog is open while this is set. */
  sidecar: SideCar | null
  onClose: () => void
}

/** Edit how Restart relaunches a SideCar: the start command and where it runs. */
export const SideCarStartConfigDialog: Component<SideCarStartConfigDialogProps> = (props) => {
  const { t } = useI18n()
  const [command, setCommand] = createSignal("")
  const [cwd, setCwd] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  createEffect(() => {
    const sidecar = props.sidecar
    if (!sidecar) return
    setCommand(sidecar.startCommand ?? "")
    setCwd(sidecar.startCwd ?? "")
    setError(null)
  })

  async function save() {
    const sidecar = props.sidecar
    if (!sidecar || saving()) return
    setSaving(true)
    setError(null)
    try {
      // Empty strings clear the stored values; the SSE update refreshes the list.
      await serverApi.updateSidecar(sidecar.id, { startCommand: command().trim(), startCwd: cwd().trim() })
      props.onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.sidecar !== null} onOpenChange={(open) => !open && !saving() && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay class="modal-overlay z-[60]" />
        <div class="fixed inset-0 z-[1310] flex items-center justify-center p-4">
          <Dialog.Content class="modal-surface w-full max-w-lg p-6 flex flex-col gap-4">
            <div>
              <Dialog.Title class="text-xl font-semibold text-primary">{t("sidecars.startCommand.edit")}</Dialog.Title>
              <Dialog.Description class="text-sm text-secondary mt-2">
                {t("sidecars.startCommand.prompt", { name: props.sidecar?.name ?? "" })}
              </Dialog.Description>
            </div>

            <form
              class="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                void save()
              }}
            >
              <label class="flex flex-col gap-1">
                <span class="text-sm font-medium text-secondary">{t("sidecars.form.startCommand")}</span>
                <input
                  class="selector-input w-full"
                  value={command()}
                  placeholder={t("sidecars.form.startCommand.placeholder")}
                  onInput={(event) => setCommand(event.currentTarget.value)}
                  autofocus
                />
              </label>

              <label class="flex flex-col gap-1">
                <span class="text-sm font-medium text-secondary">{t("sidecars.form.startCwd")}</span>
                <input
                  class="selector-input w-full"
                  value={cwd()}
                  placeholder={t("sidecars.form.startCwd.placeholder")}
                  onInput={(event) => setCwd(event.currentTarget.value)}
                />
                <span class="text-xs text-muted">{t("sidecars.form.startCwd.help")}</span>
              </label>

              <Show when={error()}>
                <div class="text-sm text-red-500" role="alert">{error()}</div>
              </Show>

              <div class="flex justify-end gap-2">
                <button type="button" class="selector-button selector-button-secondary" disabled={saving()} onClick={props.onClose}>
                  {t("alertDialog.actions.cancel")}
                </button>
                <button type="submit" class="selector-button selector-button-primary" disabled={saving()}>
                  <Show when={saving()}>
                    <Loader2 class="w-4 h-4 animate-spin" />
                  </Show>
                  <span>{t("sidecars.startCommand.save")}</span>
                </button>
              </div>
            </form>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  )
}
