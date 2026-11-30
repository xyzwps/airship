import { IconButton } from '@airship/sdk'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { jobEvent, loadImages, nextJobId, pullArgs, rmiArgs, type WslcChunk, type WslcExit, type WslcRunner } from './cli'
import { cleanWslcError, errorMessage, isRemovalConflict, pullIsUpToDate, type RawImage } from './parse'
import {
  NEVER_REFRESHED,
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
import { useShellEvents } from './hooks'

/**
 * The Images page: a column of images + two actions (pull, delete).
 *
 * This page **never auto-polls**: images do not start and stop like containers — idle means not
 * one command is sent. Delete only upgrades to force delete after the plain delete is refused by
 * the engine with "in use" — that one really takes the image off the disk and leaves its
 * containers unable to start again, so it is not offered ordinarily.
 *
 * Pulling opens one card: the wslc on this machine does not stream output mid-run (all three
 * routes — pipe, file, pseudo-TTY — observed identical), so during "in progress" the waited time
 * is the only thing truly moving; output lines, once they arrive, sit in the card verbatim.
 */

const EMPTY_SEARCH = 'No matching images'
const EMPTY_REFERENCE = 'Enter an image reference to pull first, e.g. docker.1ms.run/library/redis:7.'
const FORCE_HINT = ' This image is used by containers; click "Force delete" once more to remove it from disk.'
const FOOTER_NOTE = '· Images do not change on their own; the list refreshes after a pull or a delete'
const PULL_PLACEHOLDER = 'Image reference, e.g. docker.1ms.run/library/redis:7'
const NO_OUTPUT_YET = 'The wslc on this machine only reports detailed output once it finishes.'

type JobKind = 'pull' | 'rmi'
type CardState = 'running' | 'done' | 'failed' | 'cancelled'

const CARD_STATE_LABEL: Record<Exclude<CardState, 'running'>, string> = {
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled'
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
  outcome: string
}

export function ImagesView({ runner }: { runner: WslcRunner }): JSX.Element {
  const api = runner.api

  const [all, setAll] = useState<RawImage[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [pullText, setPullText] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  /** References already upgraded to "force delete": a decision the user just made — a refresh must not wipe it */
  const [forceFor, setForceFor] = useState<Record<string, boolean>>({})
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)
  const [card, setCard] = useState<PullCard | null>(null)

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
        setError(errorMessage(err))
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
  const closeCard = (ofJob: string, state: CardState, outcome: string): void => {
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
        outcome: ''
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
      setError(message)
      if (kind === 'pull') closeCard(id, 'failed', message)
    })
  }

  const pull = (): void => {
    if (busy.current) return
    const reference = pullText.trim()
    if (reference.length === 0) {
      // An empty reference never starts a process; it only gets one human sentence
      setNotice(null)
      setError(EMPTY_REFERENCE)
      return
    }
    try {
      begin('pull', pullArgs(reference), reference, false)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const remove = (image: RawImage): void => {
    if (busy.current) return
    const reference = imageReference(image)
    const force = forceFor[reference] === true
    if (!window.confirm(confirmText(image, force))) return
    try {
      begin('rmi', rmiArgs(reference, force), reference, force)
    } catch (err) {
      setError(errorMessage(err))
    }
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
        const line = `Cancelled pull of ${current.reference}`
        setNotice(line)
        closeCard(current.jobId, 'cancelled', line)
        return
      }
      if (result.code === 0) {
        const line = pullIsUpToDate(result.stdout)
          ? `${current.reference} is already up to date`
          : `Pulled ${current.reference}`
        setNotice(line)
        closeCard(current.jobId, 'done', line)
        void refresh()
        return
      }
      const message = cleanWslcError(result.stderr)
      setError(message)
      closeCard(current.jobId, 'failed', message)
      return
    }

    if (result.code === 0) {
      setNotice(`Deleted ${current.reference}`)
      setForceFor((prev) => ({ ...prev, [current.reference]: false }))
      void refresh()
      return
    }

    const message = cleanWslcError(result.stderr)
    // Only the "in use by containers" class of failure upgrades to force delete; other failures never get this destructive option
    const conflict = current.kind === 'rmi' && !current.forced && isRemovalConflict(`${result.stderr}\n${result.stdout}`)
    if (conflict) {
      setForceFor((prev) => ({ ...prev, [current.reference]: true }))
      setError(`${message}${FORCE_HINT}`)
    } else {
      setError(message)
    }
  })

  const visible = all.filter((image) => imageMatches(image, search))
  const pulling = pending?.kind === 'pull' ? pending : null

  return (
    <div className="wsld__page">
      <div className="wsld__toolbar row">
        <input
          className="input wsld__search"
          placeholder="Search repo / tag / ID"
          aria-label="Search repo / tag / ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="spacer" />
        <span className="hint">{imagesSummary(all)}</span>
        <span className="hint wsld__refreshed">
          Last refreshed {lastRefresh === null ? NEVER_REFRESHED : clockOfDay(lastRefresh)}
        </span>
        <IconButton
          icon="refresh"
          label="Refresh image list (wslc images --format json)"
          testId="images-refresh"
          disabled={pending !== null}
          onClick={() => void refresh(true)}
        />
      </div>

      <div className="wsld__pull row">
        <span className="wsld__field">Pull</span>
        <input
          data-test="images-pull-box"
          aria-label="Image reference"
          className="input wsld__pull-input"
          placeholder={PULL_PLACEHOLDER}
          value={pullText}
          disabled={pulling !== null}
          onChange={(e) => setPullText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') pull()
          }}
        />
        {pulling === null ? (
          <button type="button" className="btn btn--primary" data-test="images-pull" disabled={pending !== null || pullText.trim().length === 0} onClick={pull}>
            Pull
          </button>
        ) : (
          <button type="button" className="btn" data-test="images-cancel" onClick={cancelPull}>
            Cancel
          </button>
        )}
        {pulling !== null && (
          <span className="hint">
            Pulling {pulling.reference}
            <span className="spinner" />
          </span>
        )}
      </div>

      {error !== null && <div className="wsld__bar wsld__bar--error error">{error}</div>}
      {notice !== null && <div className="wsld__bar wsld__bar--ok">{notice}</div>}

      <div className="wsld__images">
        {visible.map((image) => {
          const reference = imageReference(image)
          const force = forceFor[reference] === true
          const here = pending?.kind === 'rmi' && pending.reference === reference
          return (
            <div className="wsld__image" key={reference}>
              <div className="wsld__image-main row">
                <span className="wsld__image-name">{imageDisplayName(image)}</span>
                <span className="wsld__image-size mono">{imageSizeText(image)}</span>
                <span className="wsld__image-usage hint">{imageUsageText(image)}</span>
                <span className="spacer" />
                {here && <span className="spinner" />}
                <IconButton
                  icon="remove"
                  label={force ? 'Force-delete image reference (wslc rmi -f)' : 'Delete image reference (wslc rmi)'}
                  testId={`images-remove-${reference}`}
                  danger={force}
                  disabled={pending !== null}
                  onClick={() => remove(image)}
                />
              </div>
              <div className="wsld__image-sub hint mono">{imageSubtleLine(image)}</div>
            </div>
          )
        })}
        {visible.length === 0 && all.length > 0 && <div className="hint wsld__empty">{EMPTY_SEARCH}</div>}
      </div>

      <div className="wsld__footer hint">{FOOTER_NOTE}</div>

      {card !== null && (
        <div className="wsld__modal">
          {/* Clicking the outer layer does not dismiss: this round's timer and output are being watched — a stray click must not erase them */}
          <div className="wsld__modal-backdrop" />
          <section
            className="wsld__modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Pull progress"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setCard(null)
            }}
          >
            <header className="wsld__card-head row">
              <span className="wsld__card-title">Pull {card.reference}</span>
              <span className="spacer" />
              {card.state === 'running' && (
                <button type="button" className="btn" data-test="images-card-cancel" onClick={cancelPull}>
                  Cancel
                </button>
              )}
              <button type="button" className="btn" data-test="images-card-close" onClick={() => setCard(null)}>
                Close
              </button>
            </header>
            <p className="wsld__card-line mono" data-test="images-card-command">
              {card.command}
            </p>
            <p className="wsld__card-line" data-test="images-card-status">
              {card.state === 'running'
                ? `In progress · waited ${elapsedText(card.seconds)}`
                : `${CARD_STATE_LABEL[card.state]} · took ${elapsedText(card.seconds)}`}
            </p>
            {card.outcome !== '' && <p className="wsld__card-line">{card.outcome}</p>}
            <div className="wsld__card-log mono" data-test="images-card-output">
              {card.lines.length === 0 ? (
                <p className="hint">{NO_OUTPUT_YET}</p>
              ) : (
                card.lines.map((line, index) => <p key={index}>{line}</p>)
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

/** Ask before deleting: an unused image gets "this only untags", an in-use one gets the whole story before the press */
function confirmText(image: RawImage, force: boolean): string {
  const reference = imageReference(image)
  const count = imageContainerCount(image)
  if (force) return `Force-delete image: this image is referenced by ${count} containers; after the forced delete those containers will not be able to start again.`
  const lines = [`Delete image reference ${reference}?`]
  if (count > 0) lines.push(`This image is referenced by ${count} containers; a plain delete will be refused — you can then choose force delete.`)
  lines.push('If this image has other tags, this step only untags the current one.')
  return lines.join('\n')
}
