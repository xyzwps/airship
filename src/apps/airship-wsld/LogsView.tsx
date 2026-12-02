import { useEffect, useRef, useState, type JSX } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@airship/components'
import {
  ALL_LINES,
  DEFAULT_TAIL_LINES,
  TAIL_CHOICES,
  jobEvent,
  logsArgs,
  nextJobId,
  nowEpochSeconds,
  type WslcChunk,
  type WslcExit,
  type WslcRunner
} from './cli'
import { cleanWslcError, errorMessage, prettyLine, prepareLogLines } from './parse'
import { clockOfDay } from './model'
import { useUi, type Msg } from './lang'
import { useShellEvents } from './hooks'

/**
 * The "Logs" tab of the container detail: two reading modes, each with its own command and its own text.
 *
 * "View logs" = a one-shot read, optionally the trailing N lines;
 * "Live logs" = from the moment of the press only new lines arrive, **no history rewind**
 * (observed: `logs -f` without `--since` first dumps the entire history — that is not live).
 *
 * Notice sentences live in lang.ts and are held in state as {key}/{raw}, so a language switch
 * re-paints them; log lines themselves are wslc's raw words and never translate.
 */

/** At most this many lines stay on screen: live following overnight must not eat all the memory; the dropped count is spoken in the status bar */
export const MAX_DISPLAYED_LINES = 2000

interface Props {
  runner: WslcRunner
  /** Which container is being looked at: a name or an ID both work */
  containerRef: string
  running: boolean
  /** Whether the tab currently faces the logs side */
  active: boolean
}

export function LogsView({ runner, containerRef, running, active }: Props): JSX.Element {
  const api = runner.api
  const { t, say } = useUi()

  const [tail, setTail] = useState<number>(DEFAULT_TAIL_LINES)
  const [timestamps, setTimestamps] = useState(false)
  const [autoScroll, setAutoScroll] = useState(true)
  const [shown, setShown] = useState<string[]>([])
  const [dropped, setDropped] = useState(0)
  const [notice, setNotice] = useState<Msg | null>(null)
  const [loadedAt, setLoadedAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [following, setFollowing] = useState(false)

  const box = useRef<HTMLPreElement | null>(null)
  /** Only one log process attaches at a time: the latch lives in a ref so the click handler and the event callback read the same one */
  const busyRef = useRef(false)
  const job = useRef<string | null>(null)
  const stoppedByUser = useRef(false)
  const received = useRef(0)
  /** Chunk tails are often half a line — hold them back until the next piece completes the line */
  const partial = useRef('')
  const stampOption = useRef(timestamps)
  const lines = useRef<string[]>([])
  const droppedCount = useRef(0)

  const paint = (): void => {
    setShown([...lines.current])
    setDropped(droppedCount.current)
    setLoadedAt(Date.now())
  }

  const wipeScreen = (): void => {
    lines.current = []
    droppedCount.current = 0
    setShown([])
    setDropped(0)
    setLoadedAt(null)
  }

  /** Append lines + trim to the cap: the dropped count is spoken in the status bar instead of silently eating the screen */
  const appendLines = (incoming: string[]): void => {
    if (incoming.length === 0) return
    lines.current = lines.current.concat(incoming)
    if (lines.current.length > MAX_DISPLAYED_LINES) {
      const excess = lines.current.length - MAX_DISPLAYED_LINES
      lines.current = lines.current.slice(excess)
      droppedCount.current += excess
    }
    paint()
  }

  /* ---------------- the two reading modes ---------------- */

  const readOnce = async (): Promise<void> => {
    if (busyRef.current) return
    let args: string[]
    try {
      args = logsArgs({ containerRef, tailLines: tail, timestamps, follow: false })
    } catch (err) {
      setNotice({ raw: errorMessage(err) })
      return
    }

    busyRef.current = true
    setBusy(true)
    setNotice(null)
    try {
      const result = await runner.run(args)
      if (result.code === 0) {
        const prepared = prepareLogLines(result.stdout, timestamps)
        wipeScreen()
        appendLines(prepared)
        // A stopped or never-started container is "exit code 0 + empty output" — that is normal, not a failure
        setNotice(prepared.length === 0 ? { key: 'logs.emptyNotice' } : null)
      } else {
        // A failed read only fills the notice slot; the log text area keeps its pre-failure content
        setNotice({ raw: cleanWslcError(result.stderr) })
      }
    } catch (err) {
      setNotice({ raw: errorMessage(err) })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const startFollow = async (): Promise<void> => {
    if (busyRef.current || !running) return
    let args: string[]
    try {
      args = logsArgs({ containerRef, timestamps, follow: true, sinceEpochSeconds: nowEpochSeconds() })
    } catch (err) {
      setNotice({ raw: errorMessage(err) })
      return
    }

    const jobId = nextJobId('logs')
    busyRef.current = true
    setBusy(true)
    setFollowing(true)
    stoppedByUser.current = false
    received.current = 0
    partial.current = ''
    stampOption.current = timestamps
    job.current = jobId
    // A new live round starts from blank: the history read last time must not mix in
    wipeScreen()
    setNotice(null)

    try {
      await runner.start(jobId, args)
    } catch (err) {
      job.current = null
      busyRef.current = false
      setBusy(false)
      setFollowing(false)
      setNotice({ raw: errorMessage(err) })
    }
  }

  const stopFollow = async (): Promise<void> => {
    const jobId = job.current
    if (!jobId) return
    stoppedByUser.current = true
    const killed = await runner.kill(jobId).catch(() => false)
    // The process just ended on its own: that sentence belongs to the exit path, this one does not steal it
    if (!killed) stoppedByUser.current = false
  }

  /* ---------------- events flowing back ---------------- */

  const onExit = (result: WslcExit): void => {
    job.current = null
    busyRef.current = false
    setBusy(false)
    setFollowing(false)

    const rest = partial.current.replace(/\r$/, '')
    partial.current = ''
    if (rest.length > 0) {
      received.current += 1
      appendLines([prettyLine(rest, stampOption.current)])
    }

    if (stoppedByUser.current) {
      stoppedByUser.current = false
      setNotice({ key: 'logs.stopped' })
      return
    }
    if (result.code !== 0) {
      setNotice({ raw: cleanWslcError(result.stderr) })
      return
    }
    // When the container gets stopped, wslc exits quietly without a "container ended" line — the UI has to say it on its behalf
    setNotice(received.current === 0 ? { key: 'logs.endedEmpty' } : { key: 'logs.ended' })
  }

  useShellEvents(api, (event) => {
    const chunk = jobEvent<WslcChunk>(event, 'job:chunk')
    if (chunk) {
      if (chunk.jobId !== job.current || chunk.stream !== 'stdout') return
      partial.current += chunk.text
      const pieces = partial.current.split('\n')
      partial.current = pieces.pop() ?? ''
      const complete = pieces.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
      if (complete.length > 0) {
        received.current += complete.length
        appendLines(complete.map((line) => prettyLine(line, stampOption.current)))
      }
      return
    }
    const exit = jobEvent<WslcExit>(event, 'job:exit')
    if (exit && exit.jobId === job.current) onExit(exit)
  })

  /* ---------------- session wrap-up ---------------- */

  // Switching containers packs up the old session at once: its lines, state, and drop count must not follow the user onto another container
  useEffect(() => {
    if (job.current) {
      stoppedByUser.current = true
      void runner.kill(job.current).catch(() => undefined)
      job.current = null
    }
    busyRef.current = false
    partial.current = ''
    received.current = 0
    setBusy(false)
    setFollowing(false)
    wipeScreen()
    setNotice(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, api])

  // Leaving the tab: only stop live; already-displayed lines stay, and coming back lands in the same place
  useEffect(() => {
    if (!active) void stopFollow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // The container has come to a stop, so this live round wraps up in place
  useEffect(() => {
    if (!running && job.current) void stopFollow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running])

  useEffect(() => {
    const el = box.current
    if (el && autoScroll) el.scrollTop = el.scrollHeight
  }, [shown, autoScroll])

  /* ---------------- rendering ---------------- */

  return (
    <div className="wsld__logs-pane">
      <div className="wsld__logbar row--wrap">
        <span className="wsld__field">{t('logs.lines')}</span>
        {/* The shared picker from its raw parts: while a read runs the whole bar freezes (WL-017), and
            the current tier has to be readable off the control (WL-007) — the thin SelectField carries
            neither the disabled flag nor a data-value on its trigger. */}
        <Select value={String(tail)} onValueChange={(next) => setTail(Number(next))} disabled={busy}>
          <SelectTrigger
            aria-label={t('logs.lines')}
            title={t('logs.lines')}
            data-field="select"
            data-value={String(tail)}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {TAIL_CHOICES.map((choice) => (
              <SelectItem key={choice} value={String(choice)} data-value={String(choice)}>
                {choice === ALL_LINES ? t('tail.all') : t('tail.lines', { n: choice })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <label className="wsld__check">
          <input
            type="checkbox"
            aria-label={t('logs.timestamps')}
            checked={timestamps}
            disabled={busy}
            onChange={(e) => setTimestamps(e.target.checked)}
          />
          <span>{t('logs.timestamps')}</span>
        </label>

        <label className="wsld__check">
          <input
            type="checkbox"
            aria-label={t('logs.autoScroll')}
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
          />
          <span>{t('logs.autoScroll')}</span>
        </label>

        <button type="button" className="btn" data-test="logs-view" disabled={busy} onClick={() => void readOnce()}>
          {t('logs.view')}
        </button>
        <button
          type="button"
          className={`btn${following ? ' btn--primary' : ''}`}
          data-test="logs-live"
          disabled={busy || !running}
          title={running ? t('logs.liveEnabled') : t('logs.liveDisabled')}
          onClick={() => void startFollow()}
        >
          {t('logs.live')}
        </button>
        <button type="button" className="btn" data-test="logs-stop-live" disabled={!following} onClick={() => void stopFollow()}>
          {t('logs.stopLive')}
        </button>
        {busy && <span className="spinner" />}
      </div>

      <pre ref={box} className="wsld__logs mono selectable">{shown.join('\n')}</pre>

      <div className="wsld__logfoot">
        <span className="hint">
          {t('logs.lineCount', { count: shown.length })}
          {loadedAt !== null && t('logs.lastLoaded', { time: clockOfDay(loadedAt) })}
          {dropped > 0 && t('logs.dropped', { count: dropped })}
        </span>
        {notice !== null && <span className="wsld__notice">{say(notice)}</span>}
      </div>
    </div>
  )
}
