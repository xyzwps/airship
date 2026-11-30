import { IconButton } from '@airship/sdk'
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
  NEVER_REFRESHED,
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
import { LogsView } from './LogsView'
import { useShellEvents } from './hooks'

/**
 * The Containers page: a column of containers on the left, the selected one's detail and logs on
 * the right.
 *
 * A row reports only identifying information (name, status dot, ports mapped onto this machine);
 * every other field lives in the detail pane. Only one action may be in flight on this page at a
 * time, and the list is not read while an action runs.
 */

const EMPTY_MACHINE = 'No containers on this machine yet'
const EMPTY_SEARCH = 'No matching containers'
const NO_SELECTION = 'Select a container on the left to see its details'
const GONE_CONTAINER = 'Container not found; it may have been deleted.'

export interface PendingAction {
  jobId: string
  id: string
  action: ContainerActionName
}

export function ContainersView({ runner }: { runner: WslcRunner }): JSX.Element {
  const api = runner.api

  const [all, setAll] = useState<RawContainer[]>([])
  const [error, setError] = useState<string | null>(null)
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
      setError(errorMessage(err))
    } finally {
      refreshing.current = false
    }
  }, [runner])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const runAction = async (action: ContainerActionName, container: RawContainer): Promise<void> => {
    if (busy.current) return // A second trigger is swallowed outright: no queueing, no stacking

    const force = action === 'remove' && isRunning(container.state)
    let args: string[]
    try {
      // No usable ID means not one step is taken: no process is even spawned
      args = containerActionArgs(action, container.id, force)
    } catch (err) {
      setError(errorMessage(err))
      return
    }

    if (action !== 'start' && !window.confirm(confirmText(action, container, force))) return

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
      setError(errorMessage(err))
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
      setError(cleanWslcError(exit.stderr))
    }
  })

  const visible = all.filter((c) => containerMatches(c, search))
  const selected = selectedId === null ? null : all.find((c) => c.id === selectedId) ?? null
  const detailOf = selected ?? null

  return (
    <div className="wsld__page">
      <div className="wsld__toolbar row">
        <input
          className="input wsld__search"
          placeholder="Search name / image / ID"
          aria-label="Search name / image / ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="hint">{containersSummary(all)}</span>
        <span className="hint wsld__refreshed">
          Last refreshed {lastRefresh === null ? NEVER_REFRESHED : clockOfDay(lastRefresh)}
        </span>
        <IconButton
          icon="refresh"
          label="Refresh container list (wslc list -a)"
          testId="containers-refresh"
          disabled={pending !== null}
          onClick={() => void refresh()}
        />
      </div>

      {error !== null && <div className="wsld__bar wsld__bar--error error">{error}</div>}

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
                {rowBusy && <span className="spinner" />}
                <IconButton
                  icon="start"
                  label="Start container (wslc start)"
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
              {all.length === 0 ? EMPTY_MACHINE : EMPTY_SEARCH}
            </div>
          )}
        </div>

        <div className="wsld__detail">
          {detailOf === null ? (
            <div className="placeholder">
              {selectedId === null ? NO_SELECTION : GONE_CONTAINER}
            </div>
          ) : (
            <>
              <div className="wsld__detail-head row">
                <span className="wsld__title">{containerLabel(detailOf)}</span>
                <span className={`wsld__badge${isRunning(detailOf.state) ? ' wsld__badge--on' : ''}`}>
                  {stateLabel(detailOf)}
                </span>
                <span className="spacer" />
                <IconButton
                  icon="start"
                  label="Start container (wslc start)"
                  testId="detail-start"
                  disabled={pending !== null || isRunning(detailOf.state)}
                  onClick={() => void runAction('start', detailOf)}
                />
                <IconButton
                  icon="stop"
                  label="Stop container (wslc stop)"
                  testId="detail-stop"
                  disabled={pending !== null || !isRunning(detailOf.state)}
                  onClick={() => void runAction('stop', detailOf)}
                />
                <IconButton
                  icon="restart"
                  label="Restart container (wslc restart)"
                  testId="detail-restart"
                  disabled={pending !== null}
                  onClick={() => void runAction('restart', detailOf)}
                />
                <IconButton
                  icon="remove"
                  label="Delete container (wslc remove)"
                  testId="detail-remove"
                  danger
                  disabled={pending !== null}
                  onClick={() => void runAction('remove', detailOf)}
                />
              </div>

              <div className="wsld__tabs row">
                <IconButton
                  icon="detail"
                  label="Basic info and runtime state"
                  testId="tab-detail"
                  on={pane === 'detail'}
                  onClick={() => setPane('detail')}
                />
                <IconButton
                  icon="logs"
                  label="Container logs"
                  testId="tab-logs"
                  on={pane === 'logs'}
                  onClick={() => setPane('logs')}
                />
              </div>

              <div className="wsld__pane" hidden={pane !== 'detail'}>
                {containerSections(detailOf).map((section) => (
                  <section className="card" key={section.title}>
                    <h4 className="card__title">{section.title}</h4>
                    <dl className="wsld__fields">
                      {section.fields.map((field) => (
                        <Fragment key={field.label}>
                          <dt>{field.label}</dt>
                          <dd className="mono">{field.value}</dd>
                        </Fragment>
                      ))}
                    </dl>
                  </section>
                ))}
                <section className="card">
                  <h4 className="card__title">Labels</h4>
                  <Labels raw={detailOf.labels} />
                </section>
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

/** Actions that interrupt whatever runs inside the container ask first; the wording follows the running state at the moment of the press */
function confirmText(action: ContainerActionName, container: RawContainer, force: boolean): string {
  const name = containerLabel(container)
  if (action === 'stop') return `Stop container ${name}? The processes running inside will be terminated (wslc stop).`
  if (action === 'restart') return `Restart container ${name}? Processes inside the container will be interrupted during the restart (wslc restart).`
  const body = `Delete container ${name}? This action cannot be undone.`
  return force ? `${body}\nThis container is running; it will be force-stopped and deleted (wslc remove -f).` : body
}
