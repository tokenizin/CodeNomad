import { createMemo, createSignal, Show, onMount, type Component } from "solid-js"
import { Globe, Loader2, Plus } from "lucide-solid"
import { useI18n } from "../../lib/i18n"
import { serverApi } from "../../lib/api-client"
import { ensureSidecarsLoaded } from "../../stores/sidecars"
import { SideCarsListCard } from "./sidecars-list-card"

function deriveSidecarId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
}

export const SideCarsSettingsSection: Component = () => {
  const { t } = useI18n()
  const [name, setName] = createSignal("")
  const [port, setPort] = createSignal("3000")
  const [insecure, setInsecure] = createSignal(false)
  const [prefixMode, setPrefixMode] = createSignal<"strip" | "preserve">("strip")
  const [startCommand, setStartCommand] = createSignal("")
  const [startCwd, setStartCwd] = createSignal("")
  const [creating, setCreating] = createSignal(false)
  const [formError, setFormError] = createSignal<string | null>(null)

  onMount(() => {
    void ensureSidecarsLoaded()
  })

  const derivedId = createMemo(() => deriveSidecarId(name()) || "your-sidecar")

  async function handleCreate() {
    const trimmedName = name().trim()
    const nextPort = Number(port())
    if (!trimmedName || !Number.isInteger(nextPort) || nextPort <= 0 || nextPort > 65535) {
      setFormError(t("sidecars.form.validation"))
      return
    }

    setCreating(true)
    setFormError(null)
    try {
      await serverApi.createSidecar({
        kind: "port",
        name: trimmedName,
        port: nextPort,
        insecure: insecure(),
        prefixMode: prefixMode(),
        ...(startCommand().trim() ? { startCommand: startCommand().trim() } : {}),
        ...(startCwd().trim() ? { startCwd: startCwd().trim() } : {}),
      })
      setName("")
      setPort("3000")
      setInsecure(false)
      setPrefixMode("strip")
      setStartCommand("")
      setStartCwd("")
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error))
    } finally {
      setCreating(false)
    }
  }

  return (
    <div class="settings-section-stack">
      <div class="settings-card">
        <div class="settings-card-header">
          <div class="settings-card-heading-with-icon">
            <Globe class="settings-card-heading-icon" />
            <div>
              <h3 class="settings-card-title">{t("settings.section.sidecars.title")}</h3>
              <p class="settings-card-subtitle">{t("settings.section.sidecars.subtitle")}</p>
            </div>
          </div>
          <span class="settings-scope-badge settings-scope-badge-server">{t("settings.scope.server")}</span>
        </div>

        <div class="settings-card-content">
          <div class="settings-toggle-row settings-toggle-row-compact">
            <div>
              <div class="settings-toggle-title">{t("sidecars.form.name")}</div>
              <div class="settings-toggle-caption">{t("sidecars.basePath")}: <code>/sidecars/{derivedId()}</code></div>
            </div>
            <input
              class="selector-input w-full max-w-xs"
              value={name()}
              onInput={(event) => {
                setFormError(null)
                setName(event.currentTarget.value)
              }}
            />
          </div>

          <div class="settings-toggle-row settings-toggle-row-compact">
            <div>
              <div class="settings-toggle-title">{t("sidecars.form.port")}</div>
              <div class="settings-toggle-caption">127.0.0.1</div>
            </div>
            <input
              class="selector-input w-full max-w-xs"
              value={port()}
              onInput={(event) => {
                setFormError(null)
                setPort(event.currentTarget.value)
              }}
              inputMode="numeric"
            />
          </div>

          <div class="settings-toggle-row settings-toggle-row-compact">
            <div>
              <div class="settings-toggle-title">{t("sidecars.form.protocol")}</div>
              <div class="settings-toggle-caption">{t("sidecars.form.protocol.help")}</div>
            </div>
            <select class="selector-input w-full max-w-xs" value={insecure() ? "http" : "https"} onChange={(event) => setInsecure(event.currentTarget.value === "http") }>
              <option value="https">{t("sidecars.form.protocol.https")}</option>
              <option value="http">{t("sidecars.form.protocol.http")}</option>
            </select>
          </div>

          <div class="settings-toggle-row settings-toggle-row-compact">
            <div>
              <div class="settings-toggle-title">{t("sidecars.form.prefixMode")}</div>
              <div class="settings-toggle-caption">{t("sidecars.form.prefixMode.help")}</div>
            </div>
            <select class="selector-input w-full max-w-xs" value={prefixMode()} onChange={(event) => setPrefixMode(event.currentTarget.value as "strip" | "preserve") }>
              <option value="strip">{t("sidecars.form.prefixMode.strip")}</option>
              <option value="preserve">{t("sidecars.form.prefixMode.preserve")}</option>
            </select>
          </div>

          <div class="settings-toggle-row settings-toggle-row-compact">
            <div class="min-w-0">
              <div class="settings-toggle-title">{t("sidecars.form.startCommand")}</div>
              <div class="settings-toggle-caption">{t("sidecars.form.startCommand.help")}</div>
            </div>
            <input
              class="selector-input w-full max-w-xs flex-none"
              value={startCommand()}
              placeholder={t("sidecars.form.startCommand.placeholder")}
              onInput={(event) => setStartCommand(event.currentTarget.value)}
            />
          </div>

          <div class="settings-toggle-row settings-toggle-row-compact">
            <div class="min-w-0">
              <div class="settings-toggle-title">{t("sidecars.form.startCwd")}</div>
              <div class="settings-toggle-caption">{t("sidecars.form.startCwd.help")}</div>
            </div>
            <input
              class="selector-input w-full max-w-xs flex-none"
              value={startCwd()}
              placeholder={t("sidecars.form.startCwd.placeholder")}
              onInput={(event) => setStartCwd(event.currentTarget.value)}
            />
          </div>

          <Show when={formError()}>
            <div class="text-sm text-red-500">{formError()}</div>
          </Show>

          <div class="flex justify-end">
            <button type="button" class="selector-button selector-button-primary" disabled={creating()} onClick={() => void handleCreate()}>
              <Show when={creating()} fallback={<Plus class="w-4 h-4" />}>
                <Loader2 class="w-4 h-4 animate-spin" />
              </Show>
              <span>{t("sidecars.form.add")}</span>
            </button>
          </div>
        </div>
      </div>

      <SideCarsListCard />
    </div>
  )
}
