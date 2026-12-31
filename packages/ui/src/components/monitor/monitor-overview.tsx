import { For, Index, Match, Show, Switch, createEffect, createMemo, createSignal, on } from "solid-js"
import { useI18n } from "../../lib/i18n"
import { MONITOR_SOURCES, ancestorsOf, buildOverview } from "../../lib/monitor-overview"
import { snapshot } from "../../stores/channel-monitor"
import { ChannelBlock, SessionBlock, SessionFacts } from "./monitor-blocks"
import { sourceKey } from "./monitor-labels"
import { MonitorScene } from "./monitor-scene"
import { getToolName } from "../tool-call/utils"
import { MonitorStepDetail, StepsNow, type OpenStep } from "./monitor-steps"
import { MonitorTranscript } from "./monitor-transcript"

/** Where the overview stands: nothing for all channels, a channel, a session in it, or a step of that. */
export interface OverviewPlace {
  source?: string
  conversationId?: string
  step?: OpenStep
}

/**
 * All channels as blocks, then the sessions of one, then one session, then one tool step of it. The path on top and Escape lead back up.
 * With `solid` the first two levels are drawn in 3D as well, where the browser can.
 * Lists go by id, so a live update changes a block in place and keeps the focus on it.
 */
export function MonitorOverviewPane(props: { place: OverviewPlace; solid?: boolean; onGo: (place: OverviewPlace) => void }) {
  const { t } = useI18n()
  let here: HTMLHeadingElement | undefined
  let section: HTMLElement | undefined
  const [noScene, setNoScene] = createSignal(false)
  const solid = () => Boolean(props.solid) && !noScene() && !props.place.conversationId && sources().length > 0

  const overview = createMemo(() => buildOverview(snapshot()))
  const sources = createMemo(() => overview().channels.map((channel) => channel.source))
  const channelOf = (source?: string) => overview().channels.find((channel) => channel.source === source)
  const channel = () => channelOf(props.place.source)
  const session = () => overview().rows.get(props.place.conversationId ?? "")
  const sourceLabel = (source: string) => (MONITOR_SOURCES.includes(source) ? t(sourceKey(source)) : source)
  const openSession = (id: string) => props.onGo({ source: props.place.source, conversationId: id })

  const path = createMemo(() => {
    const { source, conversationId, step } = props.place
    const steps: Array<{ label: string; place: OverviewPlace }> = [{ label: t("monitor.overview.all"), place: {} }]
    if (source) steps.push({ label: sourceLabel(source), place: { source } })
    if (conversationId) {
      const above = ancestorsOf(overview(), conversationId).map(({ row }) => ({ label: row.title, id: row.id }))
      for (const { label, id } of [...above, { label: session()?.row.title ?? "", id: conversationId }]) {
        steps.push({ label: label || t("monitor.inbox.unknownAgent"), place: { source, conversationId: id } })
      }
    }
    if (step) steps.push({ label: getToolName(step.tool), place: props.place })
    return steps
  })
  const openStep = (step: OpenStep) => props.onGo({ ...props.place, step })

  // The block that was pressed is gone after a move, so the focus goes to the new place's name.
  createEffect(
    on(
      () => `${props.place.source} ${props.place.conversationId} ${props.place.step?.messageId} ${props.place.step?.stepId}`,
      () => {
        if (section) section.scrollTop = 0
        here?.focus({ preventScroll: true })
      },
      { defer: true },
    ),
  )

  const goUp = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || path().length < 2) return
    if ((event.target as HTMLElement).closest("input, textarea")) return
    event.preventDefault()
    event.stopPropagation()
    props.onGo(path()[path().length - 2]!.place)
  }

  /** A component, not a call: its ids are read inside, so new ones change the list and do not draw it again. */
  const SessionBlocks = (list: { ids: string[] }) => (
    <div class="monitor-blocks">
      <For each={list.ids}>
        {(id) => <Show when={overview().rows.get(id)}>{(entry) => <SessionBlock entry={entry()} onOpen={() => openSession(id)} />}</Show>}
      </For>
    </div>
  )

  return (
    <section ref={section} class="monitor-section" data-pane="overview" aria-label={t("monitor.sections.overview")} onKeyDown={goUp}>
      <nav class="monitor-path" aria-label={t("monitor.overview.path")}>
        <Index each={path().slice(0, -1)}>
          {(step) => (
            <>
              <button type="button" class="monitor-path-step" onClick={() => props.onGo(step().place)}>{step().label}</button>
              <span class="monitor-muted" aria-hidden="true">/</span>
            </>
          )}
        </Index>
        <h2 ref={here} tabIndex={-1} class="monitor-path-here" aria-current="location">{path()[path().length - 1]!.label}</h2>
      </nav>

      <Show when={props.solid && noScene()}>
        <p class="monitor-muted mb-2">{t("monitor.scene.failed")}</p>
      </Show>
      <Show when={solid()}>
        <MonitorScene
          overview={overview()}
          source={props.place.source}
          onOpen={({ source, id }) => props.onGo({ source, ...(id ? { conversationId: id } : {}) })}
          onFail={() => setNoScene(true)}
        />
      </Show>

      <Switch>
        <Match when={props.place.step}>
          {(step) => (
            <MonitorStepDetail
              conversationId={props.place.conversationId ?? ""}
              step={step()}
              canOpen={(id) => overview().rows.has(id)}
              onOpenConversation={openSession}
            />
          )}
        </Match>

        <Match when={props.place.conversationId}>
          <Show when={session()}>
            {(entry) => (
              <div class="monitor-session">
                <SessionFacts entry={entry()} />
                <StepsNow onOpen={openStep} />
                <Show when={entry().children.length > 0}><SessionBlocks ids={entry().children} /></Show>
              </div>
            )}
          </Show>
          <MonitorTranscript hideTitle onOpenStep={openStep} />
        </Match>

        <Match when={props.place.source}>
          <Show when={(channel()?.connectors.length ?? 0) > 0}>
            <h3 class="monitor-group-name">{t("monitor.overview.connections")}</h3>
            <ul class="monitor-links">
              <For each={channel()?.connectors}>
                {(link) => (
                  <li>
                    <span class="monitor-health" data-health={link.health}>{t(`monitor.health.${link.health}`)}</span>
                    <span>{link.label}</span>
                    <Show when={link.detail}><span class="monitor-muted">{link.detail}</span></Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <For each={channel()?.groups.map((group) => group.name)} fallback={<p class="monitor-muted">{t("monitor.emptyConversations")}</p>}>
            {(name) => (
              <>
                <Show when={name}><h3 class="monitor-group-name">{name}</h3></Show>
                <SessionBlocks ids={channel()?.groups.find((group) => group.name === name)?.ids ?? []} />
              </>
            )}
          </For>
        </Match>

        <Match when={!solid()}>
          <div class="monitor-blocks" data-level="channels">
            <For each={sources()} fallback={<p class="monitor-muted">{t("monitor.overview.empty")}</p>}>
              {(source) => <Show when={channelOf(source)}>{(entry) => <ChannelBlock channel={entry()} onOpen={() => props.onGo({ source })} />}</Show>}
            </For>
          </div>
        </Match>
      </Switch>
    </section>
  )
}
