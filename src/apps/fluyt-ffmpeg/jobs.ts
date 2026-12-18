import { build, defaultOutPath } from './command'
import {
  cloneState,
  human,
  isBitmapSub,
  isCover,
  subKey,
  subTitle,
  type AppState,
  type ProbeInfo,
  type StreamInfo,
  type SubRef
} from './state'

/**
 * Jobs and the queue, mirroring the Avalonia version's Logic/Jobs.cs.
 *
 * A frozen snapshot of one conversion: after submission, no UI change touches it.
 * Serial queue: one job at a time; finishing auto-picks the next; a failure does not block the rest.
 */

export type JobState = 'queued' | 'running' | 'done' | 'error' | 'killed' | 'cancelled'

export interface JobSpec {
  id: string
  no: number
  /** Source file name */
  title: string
  /** Full ffmpeg arguments, output path last */
  args: string[]
  outPath: string
  durationSec: number
  /** Temp subtitles owned by this job alone, deleted when it finishes */
  tempFiles: string[]
  state: JobState
  error: string
  /** What to say at submit time: renames, parts of a batch that did not match */
  note: string
  outSize: number
  /* Runtime progress */
  pct: number
  speed: string
  startedAt: number | null
  finishedAt: number | null
}

export function isFinished(j: JobSpec): boolean {
  return j.state === 'done' || j.state === 'error' || j.state === 'killed' || j.state === 'cancelled'
}

function eta(j: JobSpec): string {
  if (!j.startedAt || j.pct <= 2) return ''
  const elapsed = (Date.now() - j.startedAt) / 1000
  const left = (elapsed * (100 - j.pct)) / j.pct
  if (left < 5) return 'almost done'
  const m = Math.floor(left / 60)
  const s = Math.floor(left % 60)
  return `about ${m}:${String(s).padStart(2, '0')} left`
}

export function statusText(j: JobSpec): string {
  switch (j.state) {
    case 'queued':
      return 'Queued'
    case 'running':
      return j.startedAt ? `Running ${Math.round(j.pct)}%` : 'Starting'
    case 'done':
      return `Done ${human(j.outSize)}`
    case 'error':
      return 'Failed'
    case 'killed':
      return 'Stopped'
    default:
      return 'Cancelled'
  }
}

/** Second line of the row: speed and time left while running, the last error line after a failure */
export function detailText(j: JobSpec): string {
  if (j.state === 'running' && j.startedAt) {
    const bits: string[] = []
    if (j.speed.length > 0) bits.push(j.speed)
    const e = eta(j)
    if (e.length > 0) bits.push(e)
    bits.push(`${Math.round((Date.now() - j.startedAt) / 1000)} s elapsed`)
    return bits.join(' · ')
  }
  if (j.state === 'error') {
    const lines = j.error.split('\n').filter((l) => l.trim().length > 0)
    return lines.length > 0 ? lines[lines.length - 1]! : 'Failed'
  }
  return j.note
}

export class JobQueue {
  jobs: JobSpec[] = []
  running: JobSpec | null = null
  private nextNo = 1

  enqueue(j: JobSpec): JobSpec {
    j.no = this.nextNo++
    this.jobs.push(j)
    return j
  }

  get pending(): number {
    return this.jobs.filter((j) => j.state === 'queued').length
  }

  get busy(): boolean {
    return this.running !== null || this.pending > 0
  }

  /** Every output path in the list counts as taken: finished ones too, so a later job never buries an earlier result */
  get liveOutPaths(): string[] {
    return this.jobs.map((j) => j.outPath)
  }

  nextReady(): JobSpec | null {
    if (this.running !== null) return null
    return this.jobs.find((j) => j.state === 'queued') ?? null
  }

  /** Stop the running one (kill is supplied by the caller — the queue itself has no notion of processes); mark every queued one cancelled.
   *  Judge the queued ones first, then kill the running one: the kill round-trips through the runtime,
   *  and the finish event that comes back immediately picks the next job — queued ones not yet judged would be picked up. */
  stopAll(killRunning?: (j: JobSpec) => void): void {
    for (const j of this.jobs) if (j.state === 'queued') j.state = 'cancelled'
    if (this.running) killRunning?.(this.running)
  }

  clearFinished(discard?: (j: JobSpec) => void): number {
    const gone = this.jobs.filter(
      (j) =>
        (j.state === 'done' || j.state === 'killed' || j.state === 'cancelled') &&
        j !== this.running
    )
    for (const j of gone) discard?.(j)
    this.jobs = this.jobs.filter((j) => !gone.includes(j))
    if (this.running && !this.jobs.includes(this.running)) this.running = null
    return gone.length
  }

  remove(j: JobSpec, discard?: (j: JobSpec) => void): boolean {
    if (j === this.running || !isFinished(j)) return false
    const i = this.jobs.indexOf(j)
    if (i < 0) return false
    this.jobs.splice(i, 1)
    discard?.(j)
    return true
  }

  get summary(): string {
    const bits: string[] = []
    const run = this.jobs.filter((j) => j.state === 'running').length
    const done = this.jobs.filter((j) => j.state === 'done').length
    const bad = this.jobs.filter((j) => j.state === 'error').length
    const stopped = this.jobs.filter((j) => j.state === 'killed' || j.state === 'cancelled').length
    if (run > 0) bits.push(`Running ${run}`)
    if (this.pending > 0) bits.push(`Queued ${this.pending}`)
    if (done > 0) bits.push(`Done ${done}`)
    if (bad > 0) bits.push(`Failed ${bad}`)
    if (stopped > 0) bits.push(`Stopped ${stopped}`)
    return bits.length > 0 ? bits.join(' · ') : 'Queue empty'
  }
}

/** When the queue already holds the same output name, auto-shift to _2, _3 — two jobs must not overwrite each other */
export function uniquePath(path: string, taken: string[]): string {
  const set = new Set(taken.map((t) => t.toLowerCase()))
  if (!set.has(path.toLowerCase())) return path
  const slash = path.lastIndexOf('/')
  const bs = path.lastIndexOf('\\')
  const cut = Math.max(slash, bs)
  const dir = cut >= 0 ? path.slice(0, cut + 1) : ''
  const base = cut >= 0 ? path.slice(cut + 1) : path
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  for (let i = 2; i < 100; i++) {
    const cand = `${dir}${stem}_${i}${ext}`
    if (!set.has(cand.toLowerCase())) return cand
  }
  return path
}

let tempSeq = 0

function ownTempPath(key: string): string {
  const d = new Date()
  const pad = (v: number): string => String(v).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  tempSeq += 1
  return `fcb_job_${stamp}_${tempSeq}_${key}.srt`
}

export interface FromStateResult {
  spec: JobSpec | null
  error: string
}

/**
 * Freeze this UI configuration into a job.
 * mine is "burn-in subtitle key → absolute path of the temp file this job owns exclusively", copied by the caller before passing in;
 * the job snapshot keeps its own copy, so whatever the UI does afterwards cannot touch it.
 */
export function fromState(
  s: AppState,
  q: JobQueue,
  mine: Record<string, string>
): FromStateResult {
  if (!s.probe) return { spec: null, error: 'No video opened yet.' }

  const burn = burnEmbedded(s)
  for (const sub of burn) {
    const shared = s.extracted[subKey(sub)]
    if (!shared) return { spec: null, error: 'Subtitles have not been extracted yet; wait a moment before submitting.' }
  }

  const want = s.out.path.length > 0 ? s.out.path : `out.${s.out.container}`
  const outPath = uniquePath(want, q.liveOutPaths)

  const spec: JobSpec = {
    id: `j${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    no: 0,
    title: s.probe.name,
    args: [],
    outPath,
    durationSec: s.probe.duration,
    tempFiles: Object.values(mine),
    state: 'queued',
    error: '',
    note: '',
    outSize: 0,
    pct: 0,
    speed: '',
    startedAt: null,
    finishedAt: null
  }

  spec.args = build(s, mine)
  spec.args[spec.args.length - 1] = outPath
  if (outPath.toLowerCase() !== want.toLowerCase()) {
    spec.note = `Output name clashed with one already queued, renamed to ${outPath.split(/[\\/]/).pop()}`
  }
  return { spec, error: '' }
}

function burnEmbedded(s: AppState) {
  return s.keep.subMode === 'burn' ? s.keep.subs.filter((x) => x.embedded) : []
}

export interface ForTargetResult {
  spec: JobSpec | null
  error: string
}

/**
 * Batch: processing and output settings are copied over; streams are re-selected against the target file;
 * anything that does not line up goes into the note. Mirrors the Avalonia version's Jobs.ForTargetAsync.
 *
 * Difference from a single submit: burn-in subtitles must be re-extracted per target file, and extraction
 * is async and lands on disk, so this returns "which subtitles to extract" (extractRequests); the caller
 * extracts, backfills extracted, then builds.
 */
export interface ExtractRequest {
  key: string
  rel: number
  destName: string
}

export function forTarget(
  cfg: AppState,
  target: ProbeInfo,
  q: JobQueue
): { state: AppState; notes: string[]; extractRequests: ExtractRequest[] } {
  const notes: string[] = []
  const s = cloneState(cfg)
  s.probe = target

  const v = target.streams.find((x) => x.type === 'video' && !isCover(x))
  s.keep.videoRel = v?.rel ?? null
  if (!v) notes.push('No main video stream')

  if (cfg.keep.audioRels.length > 0) {
    s.keep.audioRels = []
    const langs = cfg.keep.audioRels.map(
      (r) => cfg.probe?.streams.find((x) => x.type === 'audio' && x.rel === r)?.lang ?? ''
    )
    for (const lang of langs) {
      const free = (x: StreamInfo): boolean =>
        x.type === 'audio' && !s.keep.audioRels.includes(x.rel)
      const hit =
        (lang.length > 0
          ? target.streams.find((x) => free(x) && x.lang.toLowerCase() === lang.toLowerCase())
          : null) ??
        target.streams.find((x) => free(x) && x.isDefault) ??
        target.streams.find(free)
      if (hit) s.keep.audioRels.push(hit.rel)
    }
    if (s.keep.audioRels.length < langs.length)
      notes.push(`Only ${s.keep.audioRels.length}/${langs.length} audio tracks matched`)
  } else {
    s.keep.audioRels = []
  }

  const kept: SubRef[] = []
  for (const sub of cfg.keep.subs) {
    if (!sub.embedded) {
      notes.push('External subtitle file has no counterpart; batch skips it')
      continue
    }
    const src = cfg.probe?.streams.find((x) => x.type === 'subtitle' && x.rel === sub.rel)
    const hit =
      (src && src.title.length > 0
        ? target.streams.find((x) => x.type === 'subtitle' && x.title === src.title)
        : null) ??
      (src && src.lang.length > 0
        ? target.streams.find(
            (x) => x.type === 'subtitle' && x.lang === src.lang && !isBitmapSub(x)
          )
        : null) ??
      (src && src.lang.length > 0
        ? target.streams.find((x) => x.type === 'subtitle' && x.lang === src.lang)
        : null)
    if (!hit) {
      notes.push(`No subtitle track matching "${subTitle(sub)}" was found; this file carries no subtitles`)
      continue
    }
    if (cfg.keep.subMode === 'burn' && isBitmapSub(hit)) {
      notes.push(`"${subTitle(sub)}" is a bitmap subtitle in this track; it cannot be burned in, skipped`)
      continue
    }
    kept.push({ embedded: true, rel: hit.rel, extId: 0, path: '', name: hit.title })
  }
  s.keep.subs = kept

  s.out.pathTouched = false
  defaultOutPath(s)
  const outPath = uniquePath(s.out.path, q.liveOutPaths)
  if (outPath.toLowerCase() !== s.out.path.toLowerCase())
    notes.push(`Output name clashed, renamed to ${outPath.split(/[\\/]/).pop()}`)

  const extractRequests: ExtractRequest[] = burnEmbedded(s).map((sub) => ({
    key: subKey(sub),
    rel: sub.rel,
    destName: ownTempPath(subKey(sub))
  }))

  return { state: s, notes, extractRequests }
}

/** Batch job wrap-up: build the arguments once subtitles are extracted */
export function buildBatchSpec(
  s: AppState,
  extracted: Record<string, string>,
  outPath: string,
  note: string,
  durationSec: number,
  title: string
): JobSpec {
  const spec: JobSpec = {
    id: `j${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    no: 0,
    title,
    args: build(s, extracted),
    outPath,
    durationSec,
    tempFiles: Object.values(extracted),
    state: 'queued',
    error: '',
    note,
    outSize: 0,
    pct: 0,
    speed: '',
    startedAt: null,
    finishedAt: null
  }
  spec.args[spec.args.length - 1] = outPath
  return spec
}
