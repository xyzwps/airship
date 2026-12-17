import { IconButton } from '@airship/app-kit'
import { Card, CardContent, CardHeader, CardTitle, Input, Spinner } from '@airship/components'
import { Fragment, useCallback, useEffect, useRef, useState, type JSX } from 'react'
import {
  containerActionArgs,
  jobEvent,
  loadContainers,
  nextJobId,
  type ContainerActionName,
  type WslcExit,
  type WslcRunner
} from './cli'
import { cleanWslcError, errorMessage, parseLabels, type RawContainer } from './parse'
import {
  DASH,
  clockOfDay,
  containerLabel,
  containerMatches,
  containerSections,
  containerTone,
  containersSummary,
  hostPortsText,
  isRunning,
  sortContainers,
  stateLabel
} from './model'
import { useUi, type Msg } from './lang'
import { LogsView } from './LogsView'
import { useShellEvents } from './hooks'

/**
 * The Containers page: a column of containers on the left, the selected one's detail and logs on
 * the right.
 *
 * A row reports only identifying information (name, status dot, ports mapped onto this machine);
 * every other field lives in the detail pane. Only one action may be in flight on this page at a
 * time, and the list is not read while an action runs.
 *
 * All display wording lives in lang.ts: messages held in state are stored as {key,vars}/{raw},
 * so a language switch re-paints them without another wslc call.
 */

export interface PendingAction {
  jobId: string
  id: string
  action: ContainerActionName
}

export function ContainersView({ runner }: { runner: WslcRunner }): JSX.Element {
  const api = runner.api
  const { lang, t, say } = useUi()

  const [all, setAll] = useState<RawContainer[]>([])
  const [error, setError] = useState<Msg | null>(null)
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pane, setPane] = useState<'detail' | 'logs'>('detail')
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)

  /** One global latch: while an action is in flight every button is unpressable and the list is not read */
  const busy = useRef(false)
  const refreshing = useRef(false)
  const job = useRef<PendingAction | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (refreshing.current || busy.current) return
    refreshing.current = true
    try {
      const loaded = sortContainers(await loadContainers(runner))
      setAll(loaded)
      setError(null)
      setLastRefresh(Date.now())
    } catch (err) {
      // A failed read keeps the already-visible list intact and only speaks the cleaned-up sentence
      setError({ raw: errorMessage(err) })
    } finally {
      refreshing.current = false
    }
  }, [runner])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /** Actions that interrupt whatever runs inside the container ask first; the wording follows the running state at the moment of the press */
  const askText = (action: ContainerActionName, container: RawContainer, force: boolean): string => {
    const name = containerLabel(container)
    if (action === 'stop') return t('confirm.stop', { name })
    if (action === 'restart') return t('confirm.restart', { name })
    return force ? t('confirm.removeForce', { name }) : t('confirm.remove', { name })
  }

  const runAction = async (action: ContainerActionName, container: RawContainer): Promise<void> => {
    if (busy.current) return // A second trigger is swallowed outright: no queueing, no stacking

    const force = action === 'remove' && isRunning(container.state)
    let args: string[]
    try {
      // No usable ID means not one step is taken: no process is even spawned
      args = containerActionArgs(action, container.id, force)
    } catch (err) {
      setError({ raw: errorMessage(err) })
      return
    }

    if (action !== 'start' && !window.confirm(askText(action, container, force))) return

    const jobId = nextJobId('act')
    const current: PendingAction = { jobId, id: container.id, action }
    job.current = current
    busy.current = true
    setPending(current)

    try {
      await runner.start(jobId, args)
    } catch (err) {
      job.current = null
      busy.current = false
      setPending(null)
      setError({ raw: errorMessage(err) })
    }
  }

  useShellEvents(api, (event) => {
    const exit = jobEvent<WslcExit>(event, 'job:exit')
    if (!exit) return
    const current = job.current
    if (!current || exit.jobId !== current.jobId) return

    job.current = null
    busy.current = false
    setPending(null)

    if (exit.code === 0) {
      // Success triggers one extra refresh; the deleted container is gone, so the detail pane retracts to its prompt
      if (current.action === 'remove' && selectedId === current.id) setSelectedId(null)
      void refresh()
    } else {
      // Failure stands its ground: no extra refresh, the stale data stays
      setError({ raw: cleanWslcError(exit.stderr) })
    }
  })

  const visible = all.filter((c) => containerMatches(c, search))
  const selected = selectedId === null ? null : all.find((c) => c.id === selectedId) ?? null
  const detailOf = selected ?? null

  return (
    <div className="wsld__page">
      <div className="wsld__toolbar row">
        <Input
          className="wsld__search"
          placeholder={t('search.containers')}
          aria-label={t('search.containers')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {error !== null && <div className="wsld__bar wsld__bar--error error">{say(error)}</div>}

      <div className="wsld__split">
        <div className="wsld__list">
          {visible.map((container) => {
            const running = isRunning(container.state)
            const on = container.id === selectedId
            const rowBusy = pending?.id === container.id
            return (
              <div
                key={container.id}
                className={`wsld__row${on ? ' wsld__row--on' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(container.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectedId(container.id)
                }}
              >
                <span className={`wsld__dot wsld__dot--${containerTone(container)}`} />
                <span className="wsld__row-name">{containerLabel(container)}</span>
                <span className="wsld__row-ports mono">{hostPortsText(container)}</span>
                {rowBusy && <Spinner className="wsld__busy" label={t('run.executing')} />}
                <IconButton
                  icon="start"
                  label={t('aria.startContainer')}
                  testId={`row-start-${container.id}`}
                  className="wsld__row-action"
                  disabled={pending !== null || running}
                  onClick={(e) => {
                    e.stopPropagation()
                    void runAction('start', container)
                  }}
                />
              </div>
            )
          })}
          {visible.length === 0 && (
            <div className="hint wsld__empty">
              {all.length === 0 ? t('list.emptyMachine') : t('list.emptySearch')}
            </div>
          )}
        </div>

        <div className="wsld__detail">
          {detailOf === null ? (
            <div className="placeholder">
              {selectedId === null ? t('detail.none') : t('detail.gone')}
            </div>
          ) : (
            <>
              <div className="wsld__detail-head row">
                <span className="wsld__title">{containerLabel(detailOf)}</span>
                <span className={`wsld__badge${isRunning(detailOf.state) ? ' wsld__badge--on' : ''}`}>
                  {stateLabel(detailOf, lang)}
                </span>
                <span className="spacer" />
                <IconButton
                  icon="start"
                  label={t('aria.startContainer')}
                  testId="detail-start"
                  disabled={pending !== null || isRunning(detailOf.state)}
                  onClick={() => void runAction('start', detailOf)}
                />
                <IconButton
                  icon="stop"
                  label={t('aria.stopContainer')}
                  testId="detail-stop"
                  disabled={pending !== null || !isRunning(detailOf.state)}
                  onClick={() => void runAction('stop', detailOf)}
                />
                <IconButton
                  icon="restart"
                  label={t('aria.restartContainer')}
                  testId="detail-restart"
                  disabled={pending !== null}
                  onClick={() => void runAction('restart', detailOf)}
                />
                <IconButton
                  icon="remove"
                  label={t('aria.removeContainer')}
                  testId="detail-remove"
                  danger
                  disabled={pending !== null}
                  onClick={() => void runAction('remove', detailOf)}
                />
              </div>

              <div className="wsld__tabs row">
                <IconButton
                  icon="detail"
                  label={t('aria.tabDetail')}
                  testId="tab-detail"
                  on={pane === 'detail'}
                  onClick={() => setPane('detail')}
                />
                <IconButton
                  icon="logs"
                  label={t('aria.tabLogs')}
                  testId="tab-logs"
                  on={pane === 'logs'}
                  onClick={() => setPane('logs')}
                />
              </div>

              <div className="wsld__pane" hidden={pane !== 'detail'}>
                {containerSections(detailOf, lang).map((section) => (
                  <Card className="wsld__detail-card" key={section.title}>
                    <CardHeader>
                      <CardTitle>{section.title}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <dl className="wsld__fields">
                        {section.fields.map((field) => (
                          <Fragment key={field.label}>
                            <dt>{field.label}</dt>
                            <dd className="mono">{field.value}</dd>
                          </Fragment>
                        ))}
                      </dl>
                    </CardContent>
                  </Card>
                ))}
                <Card className="wsld__detail-card">
                  <CardHeader>
                    <CardTitle>{t('sec.labels')}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Labels raw={detailOf.labels} />
                  </CardContent>
                </Card>
              </div>

              <div className="wsld__pane" hidden={pane !== 'logs'}>
                <LogsView
                  runner={runner}
                  containerRef={detailOf.id}
                  running={isRunning(detailOf.state)}
                  active={pane === 'logs'}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Status bar: the machine-wide counts, the moment of the last read, and the read itself. */}
      <div className="wsld__status row">
        <span className="spacer" />
        <span className="hint">{containersSummary(all, lang)}</span>
        <span className="hint wsld__refreshed">
          {lastRefresh === null ? t('hint.notRefreshed') : t('hint.lastRefreshed', { time: clockOfDay(lastRefresh) })}
        </span>
        <IconButton
          icon="refresh"
          label={t('aria.refreshContainers')}
          testId="containers-refresh"
          disabled={pending !== null}
          onClick={() => void refresh()}
        />
      </div>
    </div>
  )
}

function Labels({ raw }: { raw: string }): JSX.Element {
  const entries = parseLabels(raw)
  if (entries.length === 0) return <div className="mono wsld__label">{DASH}</div>
  return (
    <div className="wsld__labels">
      {entries.map((entry, index) => (
        <div className="wsld__label" key={`${entry.key}-${index}`}>
          {entry.key.length > 0 && <div className="wsld__label-key">{entry.key}</div>}
          <div className="wsld__label-value mono">{entry.value}</div>
        </div>
      ))}
    </div>
  )
}
