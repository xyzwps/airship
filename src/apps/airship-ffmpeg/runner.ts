import type { AppApi } from '@airship/contract'
import { statFile } from './fileBridge'
import type { JobQueue, JobSpec } from './jobs'

/**
 * Job runner: wires JobQueue onto the app's bundled backend process (`backend.ts` in this directory).
 *
 * The renderer side only keeps `api.backend.invoke`: where ffmpeg is, how to start it, how to kill it —
 * all the backend's business; the runtime does not know this tool.
 * Streaming jobs are answered at submit time (`invoke` waits only 30 s for a reply while transcoding easily
 * runs tens of minutes); progress and completion arrive via `backend:event`'s `job:chunk` / `job:exit`.
 *
 * Progress parsing mirrors the Avalonia version's Ffmpeg.Job.Feed:
 * ffmpeg prints key=value lines to stdout through `-progress pipe:1`;
 * out_time / speed / frame / progress=end are the four we want.
 *
 * stderr keeps only the most recent 200 non-empty lines; on failure the last 6 lines become the error —
 * full stderr can reach tens of MB on long jobs, no need to keep it.
 */

const TIME_RE = /^(?:out_time|time)=(\d+:\d+:\d+\.\d+)/
const SPEED_RE = /^speed=([0-9.]+)x/
const FRAME_RE = /^frame=(\d+)/

export function feedProgress(j: JobSpec, line: string): void {
  const t = TIME_RE.exec(line)
  if (t && t[1] !== '00:00:00.000000') {
    const parts = t[1]!.split(':')
    const sec =
      Number.parseInt(parts[0]!, 10) * 3600 +
      Number.parseInt(parts[1]!, 10) * 60 +
      Number.parseFloat(parts[2]!)
    if (j.durationSec > 0) j.pct = Math.min(99.5, (sec / j.durationSec) * 100)
  }
  const sp = SPEED_RE.exec(line)
  if (sp) j.speed = `${sp[1]}x`
  if (line.startsWith('progress=end')) j.pct = 100
  void FRAME_RE.exec(line)
}

/** Shape of the backend run reply (the app's own reading of it is written in this file) */
export interface FfmpegRun {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
}

interface JobRef {
  jobId: string
}

interface JobChunk extends JobRef {
  stream: 'stdout' | 'stderr'
  text: string
}

interface JobExit extends JobRef {
  code: number | null
  signal: string | null
  /** Why it never started (the process itself failed to launch, so there is no exit code) */
  error?: string
}

export interface RunnerOptions {
  api: AppApi
  queue: JobQueue
  /** UI refresh callback */
  onChange(): void
  /** Clean up a job's temp files when it finishes (failure included) */
  onFinished(j: JobSpec): void
}

export class Runner {
  private api: AppApi
  private queue: JobQueue
  private onChange: () => void
  private onFinished: (j: JobSpec) => void
  private stderrLog = new Map<string, string[]>()
  private unsub: (() => void) | null = null

  constructor(options: RunnerOptions) {
    this.api = options.api
    this.queue = options.queue
    this.onChange = options.onChange
    this.onFinished = options.onFinished
  }

  /** Ask the backend where ffmpeg lives; the UI uses it for the ready/unavailable chip in the top bar */
  init(): Promise<string | null> {
    return this.api.backend.invoke<string | null>('locate')
  }

  /** Run to completion for full output: probe, extract subtitles, grab a subtitle preview */
  run(args: string[]): Promise<FfmpegRun> {
    return this.api.backend.invoke<FfmpegRun>('run', { args })
  }

  /** Subscribe to the job output the backend pushes */
  attach(): void {
    this.unsub = this.api.on((event) => {
      if (event.kind === 'backend:exited') {
        // The backend process is gone; the running job dies right here — otherwise it stays "Running" forever
        const running = this.queue.running
        if (running) this.handleExit(running.id, null, 'The backend process exited midway')
        return
      }
      if (event.kind !== 'backend:event') return
      if (event.method === 'job:chunk') {
        const chunk = event.payload as JobChunk
        const j = this.queue.jobs.find((x) => x.id === chunk.jobId)
        if (!j) return
        if (chunk.stream === 'stdout') {
          for (const line of chunk.text.split('\n')) feedProgress(j, line.trim())
        } else {
          const log = this.stderrLog.get(j.id) ?? []
          for (const line of chunk.text.split('\n')) {
            const t = line.trim()
            if (t.length > 0) {
              log.push(t)
              if (log.length > 200) log.shift()
            }
          }
          this.stderrLog.set(j.id, log)
        }
        this.onChange()
      } else if (event.method === 'job:exit') {
        const exit = event.payload as JobExit
        this.handleExit(exit.jobId, exit.code, exit.error)
      }
    })
  }

  detach(): void {
    this.unsub?.()
    this.unsub = null
  }

  private handleExit(jobId: string, code: number | null, why?: string): void {
    const j = this.queue.jobs.find((x) => x.id === jobId)
    if (!j) return
    j.finishedAt = Date.now()

    if (code === 0) {
      j.state = 'done'
      j.pct = 100
      void statFile(this.api, j.outPath)
        .then((s) => {
          j.outSize = s?.size ?? 0
          this.onChange()
        })
        .catch(() => undefined)
    } else if (j.state === 'running') {
      // A killed job already became 'killed' inside kill() and never reaches here
      j.state = 'error'
      const log = this.stderrLog.get(j.id) ?? []
      j.error = log.slice(-6).join('\n') || why || `ffmpeg exited with code ${code}`
    }

    if (this.queue.running === j) this.queue.running = null
    this.onFinished(j)
    this.onChange()
    void this.pump()
  }

  /** Take the next queued job and start it */
  async pump(): Promise<void> {
    if (this.queue.running) return
    const next = this.queue.nextReady()
    if (!next) return

    this.queue.running = next
    next.state = 'running'
    next.startedAt = Date.now()
    this.onChange()

    const args = ['-hide_banner', '-nostats', '-progress', 'pipe:1', ...next.args]
    try {
      // If ffmpeg cannot be found, the backend states why (that wording exists once, in backend.ts); it lands verbatim on this job
      await this.api.backend.invoke('start', { jobId: next.id, args })
    } catch (err) {
      next.state = 'error'
      next.error = err instanceof Error ? err.message : String(err)
      next.finishedAt = Date.now()
      this.queue.running = null
      this.onFinished(next)
      this.onChange()
      void this.pump()
    }
  }

  kill(j: JobSpec): void {
    if (j.state !== 'running') return
    j.state = 'killed'
    void this.api.backend.invoke('kill', { jobId: j.id }).catch(() => undefined)
  }

  stopAll(): void {
    this.queue.stopAll((j) => this.kill(j))
    this.onChange()
  }
}
