import { IconButton } from '@airship/app-kit'
import { Button, Dialog, DialogContent, Input, Spinner } from '@airship/components'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { jobEvent, loadImages, nextJobId, pullArgs, rmiArgs, type WslcChunk, type WslcExit, type WslcRunner } from './cli'
import { cleanWslcError, errorMessage, isRemovalConflict, pullIsUpToDate, type RawImage } from './parse'
import {
  clockOfDay,
  elapsedText,
  imageContainerCount,
  imageDisplayName,
  imageInUse,
  imageMatches,
  imageReference,
  imageSizeText,
  imageSubtleLine,
  imageUsageText,
  imagesSummary,
  sortImages
} from './model'
import { useUi, type Msg } from './lang'
import { useShellEvents } from './hooks'

/**
 * The Images page: a column of images + two actions (pull, delete).
 *
 * This page **never auto-polls**: images do not start and stop like containers — idle means not
 * one command is sent. Delete only upgrades to force delete after the plain delete is refused by
 * the engine with "in use" — that one really takes the image off the disk and leaves its
 * containers unable to start again, so it is not offered ordinarily.
 *
 * Pulling is not a common action, so it is not a row on the page: one footer button opens the
 * dialog that holds both halves of it — the reference box and, once it runs, the command line, the
 * waited time and the output. The wslc on this machine does not stream output mid-run (all three
 * routes — pipe, file, pseudo-TTY — observed identical), so during "in progress" the waited time
 * is the only thing truly moving; output lines, once they arrive, sit in the dialog verbatim.
 *
 * All display wording lives in lang.ts; outcome sentences held in state are {key,vars}/{raw},
 * so a language switch re-paints them without another wslc call.
 */

type JobKind = 'pull' | 'rmi'
type CardState = 'running' | 'done' | 'failed' | 'cancelled'

const CARD_STATE_KEY: Record<Exclude<CardState, 'running'>, string> = {
  done: 'card.done',
  failed: 'card.failed',
  cancelled: 'card.cancelled'
}

interface Pending {
  jobId: string
  kind: JobKind
  reference: string
  forced: boolean
}

interface PullCard {
  jobId: string
  reference: string
  command: string
  startedAt: number
  seconds: number
  lines: string[]
  state: CardState
  outcome: Msg | null
}

export function ImagesView({ runner }: { runner: WslcRunner }): JSX.Element {
  const api = runner.api
  const { lang, t, say } = useUi()

  const [all, setAll] = useState<RawImage[]>([])
  const [error, setError] = useState<Msg | null>(null)
  const [notice, setNotice] = useState<Msg | null>(null)
  const [search, setSearch] = useState('')
  const [pullText, setPullText] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  /** References already upgraded to "force delete": a decision the user just made — a refresh must not wipe it */
  const [forceFor, setForceFor] = useState<Record<string, boolean>>({})
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)
  const [card, setCard] = useState<PullCard | null>(null)
  const [pullOpen, setPullOpen] = useState(false)
  /** The "nothing typed yet" prompt belongs where the box is, so it speaks inside the dialog */
  const [needRef, setNeedRef] = useState(false)

  const busy = useRef(false)
  const refreshing = useRef(false)
  const job = useRef<Pending | null>(null)
  const cancelled = useRef(false)
  /** Chunk tails are often half a line — hold them back until the next piece completes the line */
  const partial = useRef('')

  const refresh = useCallback(
    async (clearNotice = false): Promise<void> => {
      if (refreshing.current || busy.current) return
      refreshing.current = true
      try {
        const loaded = sortImages(await loadImages(runner))
        const alive = new Set(loaded.filter(imageInUse).map(imageReference))
        setAll(loaded)
        setForceFor((prev) => {
          const kept: Record<string, boolean> = {}
          for (const [reference, on] of Object.entries(prev)) if (on && alive.has(reference)) kept[reference] = true
          return kept
        })
        setError(null)
        if (clearNotice) setNotice(null)
        setLastRefresh(Date.now())
      } catch (err) {
        // A failed read keeps the already-visible list intact
        setError({ raw: errorMessage(err) })
      } finally {
        refreshing.current = false
      }
    },
    [runner]
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  const jobId = card?.jobId
  const running = card?.state === 'running'
  useEffect(() => {
    if (!running || !jobId) return
    const timer = setInterval(() => {
      setCard((prev) =>
        prev && prev.jobId === jobId && prev.state === 'running'
          ? { ...prev, seconds: Math.floor((Date.now() - prev.startedAt) / 1000) }
          : prev
      )
    }, 1000)
    return () => clearInterval(timer)
  }, [running, jobId])

  /** Closing out the card: state, the last tick of the timer, and the outcome sentence all land together (the card does not close itself) */
  const closeCard = (ofJob: string, state: CardState, outcome: Msg | null): void => {
    setCard((prev) =>
      prev && prev.jobId === ofJob
        ? { ...prev, state, outcome, seconds: Math.floor((Date.now() - prev.startedAt) / 1000) }
        : prev
    )
  }

  const begin = (kind: JobKind, args: string[], reference: string, forced: boolean): void => {
    const id = nextJobId(kind)
    const current: Pending = { jobId: id, kind, reference, forced }
    job.current = current
    busy.current = true
    cancelled.current = false
    partial.current = ''
    setPending(current)
    if (kind === 'pull') {
      setCard({
        jobId: id,
        reference,
        command: `wslc ${args.join(' ')}`,
        startedAt: Date.now(),
        seconds: 0,
        lines: [],
        state: 'running',
        outcome: null
      })
    }
    // A new action clears the old notice, so stale and fresh never share the screen and mislead
    setError(null)
    setNotice(null)

    void runner.start(id, args).catch((err: unknown) => {
      job.current = null
      busy.current = false
      setPending(null)
      const message = errorMessage(err)
      setError({ raw: message })
      if (kind === 'pull') closeCard(id, 'failed', { raw: message })
    })
  }

  const pull = (): void => {
    if (busy.current) return
    const reference = pullText.trim()
    if (reference.length === 0) {
      // An empty reference never starts a process; it only gets one human sentence, right by the box
      setNeedRef(true)
      return
    }
    setNeedRef(false)
    try {
      begin('pull', pullArgs(reference), reference, false)
    } catch (err) {
      setError({ raw: errorMessage(err) })
    }
  }

  const remove = (image: RawImage): void => {
    if (busy.current) return
    const reference = imageReference(image)
    const force = forceFor[reference] === true
    if (!window.confirm(askText(image, force))) return
    try {
      begin('rmi', rmiArgs(reference, force), reference, force)
    } catch (err) {
      setError({ raw: errorMessage(err) })
    }
  }

  /** Ask before deleting: an unused image gets "this only untags", an in-use one gets the whole story before the press */
  const askText = (image: RawImage, force: boolean): string => {
    if (force) return t('confirm.imageForce', { count: imageContainerCount(image) })
    const count = imageContainerCount(image)
    const lines = [t('confirm.imageDelete', { reference: imageReference(image) })]
    if (count > 0) lines.push(t('confirm.imageInUse', { count }))
    lines.push(t('confirm.imageUntag'))
    return lines.join('\n')
  }

  const cancelPull = (): void => {
    const current = job.current
    if (!current || current.kind !== 'pull') return
    cancelled.current = true
    void runner.kill(current.jobId).catch(() => undefined)
  }

  useShellEvents(api, (event) => {
    const chunk = jobEvent<WslcChunk>(event, 'job:chunk')
    if (chunk) {
      const current = job.current
      if (current?.kind !== 'pull' || chunk.jobId !== current.jobId) return
      const pieces = (partial.current + chunk.text).split('\n')
      partial.current = pieces.pop() ?? ''
      const fresh = pieces.map((line) => line.replace(/\r$/, '')).filter((line) => line.length > 0)
      if (fresh.length === 0) return
      setCard((prev) => (prev && prev.jobId === chunk.jobId ? { ...prev, lines: [...prev.lines, ...fresh] } : prev))
      return
    }

    const exit = jobEvent<WslcExit>(event, 'job:exit')
    if (!exit) return
    const current = job.current
    if (!current || exit.jobId !== current.jobId) return

    job.current = null
    busy.current = false
    setPending(null)
    const result = exit

    if (current.kind === 'pull') {
      if (cancelled.current) {
        // Observed: killing halfway leaves no half-built image — after a cancel there is nothing to refresh, only "Cancelled" to state plainly
        cancelled.current = false
        const done: Msg = { key: 'images.cancelled', vars: { reference: current.reference } }
        setNotice(done)
        closeCard(current.jobId, 'cancelled', done)
        return
      }
      if (result.code === 0) {
        const done: Msg = pullIsUpToDate(result.stdout)
          ? { key: 'images.upToDate', vars: { reference: current.reference } }
          : { key: 'images.pulled', vars: { reference: current.reference } }
        setNotice(done)
        closeCard(current.jobId, 'done', done)
        void refresh()
        return
      }
      const message = cleanWslcError(result.stderr)
      setError({ raw: message })
      closeCard(current.jobId, 'failed', { raw: message })
      return
    }

    if (result.code === 0) {
      setNotice({ key: 'images.deleted', vars: { reference: current.reference } })
      setForceFor((prev) => ({ ...prev, [current.reference]: false }))
      void refresh()
      return
    }

    const message = cleanWslcError(result.stderr)
    // Only the "in use by containers" class of failure upgrades to force delete; other failures never get this destructive option
    const conflict = current.kind === 'rmi' && !current.forced && isRemovalConflict(`${result.stderr}\n${result.stdout}`)
    if (conflict) {
      setForceFor((prev) => ({ ...prev, [current.reference]: true }))
      setError({ key: 'images.forceError', vars: { message } })
    } else {
      setError({ raw: message })
    }
  })

  const visible = all.filter((image) => imageMatches(image, search))
  const pulling = pending?.kind === 'pull' ? pending : null

  return (
    <div className="wsld__page">
      <div className="wsld__toolbar row">
        <Input
          className="wsld__search"
          placeholder={t('search.images')}
          aria-label={t('search.images')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {error !== null && <div className="wsld__bar wsld__bar--error error">{say(error)}</div>}
      {notice !== null && <div className="wsld__bar wsld__bar--ok">{say(notice)}</div>}

      <div className="wsld__images">
        {visible.map((image) => {
          const reference = imageReference(image)
          const force = forceFor[reference] === true
          const here = pending?.kind === 'rmi' && pending.reference === reference
          return (
            <div className="wsld__image" key={reference}>
              <div className="wsld__image-main row">
                <span className="wsld__image-name">{imageDisplayName(image, lang)}</span>
                <span className="wsld__image-size mono">{imageSizeText(image)}</span>
                <span className="wsld__image-usage hint">{imageUsageText(image, lang)}</span>
                <span className="spacer" />
                {here && <Spinner className="wsld__busy" label={t('run.executing')} />}
                <IconButton
                  icon="remove"
                  label={force ? t('aria.rmiForce') : t('aria.rmi')}
                  testId={`images-remove-${reference}`}
                  danger={force}
                  disabled={pending !== null}
                  onClick={() => remove(image)}
                />
              </div>
              <div className="wsld__image-sub hint mono">{imageSubtleLine(image, lang)}</div>
            </div>
          )
        })}
        {visible.length === 0 && all.length > 0 && <div className="hint wsld__empty">{t('images.emptySearch')}</div>}
      </div>

      {/* Status bar: the machine-wide counts, the moment of the last read, the pull (one button, one
          dialog — it is not a common action, so it takes no row of its own), and the read itself. */}
      <div className="wsld__status row">
        <span className="hint">{t('images.footer')}</span>
        <span className="spacer" />
        <span className="hint">{imagesSummary(all, lang)}</span>
        <span className="hint wsld__refreshed">
          {lastRefresh === null ? t('hint.notRefreshed') : t('hint.lastRefreshed', { time: clockOfDay(lastRefresh) })}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-test="images-pull-open"
          disabled={pending !== null}
          onClick={() => setPullOpen(true)}
        >
          {t('pull.title')}
        </Button>
        <IconButton
          icon="refresh"
          label={t('aria.refreshImages')}
          testId="images-refresh"
          disabled={pending !== null}
          onClick={() => void refresh(true)}
        />
      </div>

      {/* One dialog holds both halves of a pull: the reference box, and once it runs the command
          line, the waited time, the output and the closing sentence. It never closes itself
          (IM-046), so the next reference goes in right here (IM-048); while a pull is in flight
          Escape and the outside click are refused — the round being watched must not vanish under
          a stray click (IM-040~047). */}
      <Dialog
        open={pullOpen}
        onOpenChange={(next) => {
          if (next) {
            setPullOpen(true)
            return
          }
          if (pulling !== null) return
          setPullOpen(false)
          setCard(null)
          setNeedRef(false)
        }}
      >
        <DialogContent
          className="wsld__modal-panel"
          closeLabel={t('btn.close')}
          aria-label={t('pull.title')}
          aria-describedby={undefined}
          onPointerDownOutside={(e) => {
            if (pulling !== null) e.preventDefault()
          }}
          onInteractOutside={(e) => {
            if (pulling !== null) e.preventDefault()
          }}
        >
          <span className="wsld__card-title">{t('pull.title')}</span>

          <Input
            data-test="images-pull-box"
            aria-label={t('aria.pullRef')}
            placeholder={t('images.pullPlaceholder')}
            value={pullText}
            disabled={pulling !== null}
            onChange={(e) => setPullText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') pull()
            }}
          />
          {needRef && <p className="wsld__card-line error">{t('images.needRef')}</p>}

          {card !== null && (
            <>
              <p className="wsld__card-line mono" data-test="images-card-command">
                {card.command}
              </p>
              <p className="wsld__card-line" data-test="images-card-status">
                {card.state === 'running'
                  ? t('card.running', { time: elapsedText(card.seconds) })
                  : t('card.took', { state: t(CARD_STATE_KEY[card.state]), time: elapsedText(card.seconds) })}
              </p>
              {card.outcome !== null && <p className="wsld__card-line">{say(card.outcome)}</p>}
              <div className="wsld__card-log mono" data-test="images-card-output">
                {card.lines.length === 0 ? (
                  <p className="hint">{t('images.noOutputYet')}</p>
                ) : (
                  card.lines.map((line, index) => <p key={index}>{line}</p>)
                )}
              </div>
            </>
          )}

          {/* The action goes to the bottom-right corner, after everything the eye just read */}
          <div className="wsld__pull-foot row">
            {pulling !== null && (
              <span className="hint">
                {t('images.pulling', { reference: pulling.reference })}
                <Spinner className="wsld__busy" label={t('images.pulling')} />
              </span>
            )}
            <span className="spacer" />
            {pulling === null ? (
              <Button type="button" data-test="images-pull" disabled={pending !== null || pullText.trim().length === 0} onClick={pull}>
                {t('lbl.pull')}
              </Button>
            ) : (
              <Button type="button" variant="outline" data-test="images-cancel" onClick={cancelPull}>
                {t('btn.cancel')}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
