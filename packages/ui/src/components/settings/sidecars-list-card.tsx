import { createEffect, createMemo, createSignal, For, Show, type Component } from "solid-js"
import { Loader2, Pencil, Play, Power, RotateCw, Trash2 } from "lucide-solid"
import type { SideCar, SideCarAction, SideCarActionResult } from "@codenomad/api-types"
import { useI18n } from "../../lib/i18n"
import { serverApi } from "../../lib/api-client"
import { partitionSelection, selectionAfterAction, splitResults } from "../../lib/sidecar-actions"
import { showConfirmDialog } from "../../stores/alerts"
import { sidecars, sidecarsLoading } from "../../stores/sidecars"
import { SideCarStartConfigDialog } from "./sidecar-start-config-dialog"

interface ActionReportLine {
  tone: "success" | "error"
  text: string
}

export const SideCarsListCard: Component = () => {
  const { t } = useI18n()
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set())
  const [workingIds, setWorkingIds] = createSignal<Set<string>>(new Set())
  const [pendingAction, setPendingAction] = createSignal<SideCarAction | null>(null)
  // True when the running action came from a row button, so the toolbar shows no spinner of its own.
  const [pendingFromRow, setPendingFromRow] = createSignal(false)
  const toolbarBusyWith = (action: SideCarAction) => pendingAction() === action && !pendingFromRow()
  const [deletingId, setDeletingId] = createSignal<string | null>(null)
  const [editingId, setEditingId] = createSignal<string | null>(null)
  const [report, setReport] = createSignal<ActionReportLine[]>([])

  let selectAllEl: HTMLInputElement | undefined

  const orderedSidecars = createMemo(() => Array.from(sidecars().values()).sort((a, b) => a.name.localeCompare(b.name)))
  const breakdown = createMemo(() => partitionSelection(orderedSidecars(), selectedIds()))
  const allSelected = createMemo(() => orderedSidecars().length > 0 && breakdown().selected.length === orderedSidecars().length)
  const someSelected = createMemo(() => breakdown().selected.length > 0 && !allSelected())
  const editing = createMemo(() => orderedSidecars().find((sidecar) => sidecar.id === editingId()) ?? null)
  const busy = createMemo(() => pendingAction() !== null)

  // Read the signal before the ref check so the effect always subscribes, even
  // though the checkbox only mounts once the list has loaded.
  createEffect(() => {
    const partial = someSelected()
    if (selectAllEl) selectAllEl.indeterminate = partial
  })

  function toggleOne(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function toggleAll(checked: boolean) {
    setSelectedIds(new Set<string>(checked ? orderedSidecars().map((sidecar) => sidecar.id) : []))
  }

  function describeFailure(result: SideCarActionResult, name: string): string {
    const code = result.code ?? "failed"
    const reason =
      code === "failed" || code === "unsupported" || code === "start_failed"
        ? `${t("sidecars.actions.error.failed")}${result.error ? ` (${result.error})` : ""}`
        : t(`sidecars.actions.error.${code}`)
    return t("sidecars.actions.error.line", { name, reason })
  }

  async function runAction(action: SideCarAction, explicitTargets?: SideCar[]) {
    const targets =
      explicitTargets ?? { start: breakdown().startable, stop: breakdown().stoppable, restart: breakdown().restartable }[action]
    if (targets.length === 0 || busy()) return

    // Start is not destructive, so it runs without asking; stop and restart kill processes.
    if (action !== "start") {
      const confirmKey = `sidecars.actions.${action}.confirm.${targets.length === 1 ? "one" : "other"}` as const
      const confirmed = await showConfirmDialog(t(confirmKey, { name: targets[0]!.name, count: targets.length }), {
        title: t(`sidecars.actions.${action}`),
        variant: "warning",
        confirmLabel: t(`sidecars.actions.${action}`),
      })
      if (!confirmed) return
    }

    const attemptedIds = targets.map((sidecar) => sidecar.id)
    const namesById = new Map(targets.map((sidecar) => [sidecar.id, sidecar.name]))
    setPendingAction(action)
    setPendingFromRow(explicitTargets !== undefined)
    setReport([])
    setWorkingIds(new Set(attemptedIds))

    try {
      const { results } = await serverApi.controlSidecars({ action, ids: attemptedIds })
      const outcome = splitResults(results)
      setSelectedIds((prev) => selectionAfterAction(prev, attemptedIds, outcome))

      const lines: ActionReportLine[] = []
      if (outcome.succeeded.length > 0) {
        const resultKey = { start: "started", stop: "stopped", restart: "restarted" }[action]
        const key = `sidecars.actions.result.${resultKey}`
        lines.push({ tone: "success", text: t(key, { count: outcome.succeeded.length }) })
      }
      for (const result of outcome.failed) {
        lines.push({ tone: "error", text: describeFailure(result, namesById.get(result.id) ?? result.id) })
      }
      setReport(lines)
    } catch (error) {
      setReport([{ tone: "error", text: error instanceof Error ? error.message : String(error) }])
    } finally {
      setPendingAction(null)
      setPendingFromRow(false)
      setWorkingIds(new Set<string>())
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id)
    setReport([])
    try {
      await serverApi.deleteSidecar(id)
      toggleOne(id, false)
    } catch (error) {
      setReport([{ tone: "error", text: error instanceof Error ? error.message : String(error) }])
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div class="settings-card">
      <div class="settings-card-header">
        <div>
          <h3 class="settings-card-title">{t("sidecars.settings.listTitle")}</h3>
          <p class="settings-card-subtitle">{t("sidecars.settings.listSubtitle")}</p>
        </div>
      </div>

      <div class="settings-card-content">
        <Show when={orderedSidecars().length > 0}>
          <div class="settings-toggle-row settings-toggle-row-compact" role="toolbar">
            <label class="flex items-start gap-3 cursor-pointer min-w-0">
              <input
                class="mt-0.5"
                ref={(element) => {
                  selectAllEl = element
                  element.indeterminate = someSelected()
                }}
                type="checkbox"
                checked={allSelected()}
                disabled={busy()}
                onChange={(event) => toggleAll(event.currentTarget.checked)}
                aria-label={t("sidecars.select.all")}
              />
              <span class="min-w-0">
                <span class="block text-sm text-secondary">
                  {breakdown().selected.length > 0
                    ? t("sidecars.select.count", { count: breakdown().selected.length })
                    : t("sidecars.select.hint")}
                </span>
                <Show when={breakdown().skipped.length > 0}>
                  <span class="block text-xs text-muted">{t("sidecars.actions.skipped", { count: breakdown().skipped.length })}</span>
                </Show>
              </span>
            </label>

            <div class="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                class="selector-button selector-button-secondary whitespace-nowrap"
                disabled={busy() || breakdown().startable.length === 0}
                onClick={() => void runAction("start")}
              >
                <Show when={toolbarBusyWith("start")} fallback={<Play class="w-4 h-4" />}>
                  <Loader2 class="w-4 h-4 animate-spin" />
                </Show>
                <span>
                  {t("sidecars.actions.start")} ({breakdown().startable.length})
                </span>
              </button>
              <button
                type="button"
                class="selector-button selector-button-secondary whitespace-nowrap"
                disabled={busy() || breakdown().restartable.length === 0}
                onClick={() => void runAction("restart")}
              >
                <Show when={toolbarBusyWith("restart")} fallback={<RotateCw class="w-4 h-4" />}>
                  <Loader2 class="w-4 h-4 animate-spin" />
                </Show>
                <span>
                  {t("sidecars.actions.restart")} ({breakdown().restartable.length})
                </span>
              </button>
              <button
                type="button"
                class="selector-button selector-button-secondary whitespace-nowrap"
                disabled={busy() || breakdown().stoppable.length === 0}
                onClick={() => void runAction("stop")}
              >
                <Show when={toolbarBusyWith("stop")} fallback={<Power class="w-4 h-4" />}>
                  <Loader2 class="w-4 h-4 animate-spin" />
                </Show>
                <span>
                  {t("sidecars.actions.stop")} ({breakdown().stoppable.length})
                </span>
              </button>
            </div>
          </div>
        </Show>

        <Show when={report().length > 0}>
          <div class="text-sm" role="status">
            <For each={report()}>
              {(line) => <div class={line.tone === "error" ? "text-red-500" : "text-secondary"}>{line.text}</div>}
            </For>
          </div>
        </Show>

        <Show when={!sidecarsLoading()} fallback={<div class="settings-card-message">{t("sidecars.picker.loading")}</div>}>
          <Show when={orderedSidecars().length > 0} fallback={<div class="settings-card-message">{t("sidecars.settings.empty")}</div>}>
            <For each={orderedSidecars()}>
              {(sidecar) => (
                <div class="settings-toggle-row settings-toggle-row-compact">
                  <label class="flex items-start gap-3 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      class="mt-1"
                      checked={selectedIds().has(sidecar.id)}
                      disabled={busy()}
                      onChange={(event) => toggleOne(sidecar.id, event.currentTarget.checked)}
                      aria-label={t("sidecars.select.one", { name: sidecar.name })}
                    />
                    <div class="min-w-0">
                      <div class="settings-toggle-title">{sidecar.name}</div>
                      <div class="settings-toggle-caption">
                        {t("sidecars.kind.port")} · {sidecar.insecure ? "http" : "https"}://127.0.0.1:{sidecar.port}
                      </div>
                      <div class="settings-toggle-caption">
                        {t("sidecars.basePath")}: <code>/sidecars/{sidecar.id}</code> · {t(`sidecars.form.prefixMode.${sidecar.prefixMode}`)}
                      </div>
                      <div class="settings-toggle-caption break-all">
                        {t("sidecars.form.startCommand")}:{" "}
                        <Show when={sidecar.startCommand} fallback={<span class="text-muted">{t("sidecars.startCommand.none")}</span>}>
                          <code>{sidecar.startCommand}</code>
                        </Show>
                      </div>
                      <Show when={sidecar.startCwd}>
                        <div class="settings-toggle-caption break-all">
                          {t("sidecars.form.startCwd")}: <code>{sidecar.startCwd}</code>
                        </div>
                      </Show>
                    </div>
                  </label>

                  <div class="flex items-center gap-2">
                    <span class="text-xs text-secondary min-w-[4.5rem] text-right flex items-center justify-end gap-1">
                      <Show when={workingIds().has(sidecar.id)} fallback={t(`sidecars.status.${sidecar.status}`)}>
                        <Loader2 class="w-3 h-3 animate-spin" aria-label={t("sidecars.actions.working")} />
                      </Show>
                    </span>
                    <Show when={sidecar.status !== "running"}>
                      <button
                        type="button"
                        class="selector-button selector-button-secondary"
                        disabled={busy() || !sidecar.startCommand}
                        title={sidecar.startCommand ? t("sidecars.actions.start") : t("sidecars.actions.error.no_start_command")}
                        aria-label={t("sidecars.actions.startOne", { name: sidecar.name })}
                        onClick={() => void runAction("start", [sidecar])}
                      >
                        <Show when={workingIds().has(sidecar.id) && pendingAction() === "start" && pendingFromRow()} fallback={<Play class="w-4 h-4" />}>
                          <Loader2 class="w-4 h-4 animate-spin" />
                        </Show>
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="selector-button selector-button-secondary"
                      disabled={busy()}
                      title={t("sidecars.startCommand.edit")}
                      aria-label={t("sidecars.startCommand.edit")}
                      onClick={() => setEditingId(sidecar.id)}
                    >
                      <Pencil class="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      class="selector-button selector-button-secondary"
                      disabled={busy() || deletingId() === sidecar.id}
                      onClick={() => void handleDelete(sidecar.id)}
                    >
                      <Trash2 class="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>

      <SideCarStartConfigDialog sidecar={editing()} onClose={() => setEditingId(null)} />
    </div>
  )
}
