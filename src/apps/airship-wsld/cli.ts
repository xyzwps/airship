import { cleanWslcError, parseContainers, parseImages, type RawContainer, type RawImage } from './parse'
import type { AppApi } from '@airship/contract'

/**
 * The door to the wslc side.
 *
 * Command lines are assembled here; spawning processes is left to the backend that ships with the
 * package (same directory, `backend.ts`), and the UI only asks for data and listens for results:
 *   - one-shot reads (lists, log fetches, pull wrap-up) go through `run`;
 *   - actions that must show "in progress" (start/stop/remove, live logs, image deletion) go
 *     through `start`, and the backend's `job:exit` event alone decides when they end — otherwise
 *     the UI cannot render that "in progress" stretch.
 *
 * The executable is located by the backend (the three lookup sources are documented there): no
 * hit means "not on this machine". The render side never learns which directory wslc lives in,
 * and never probes a path of its own to run.
 */

/** Shape of the backend's run / job:exit replies (this is the app's own reading of them) */
export interface WslcResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
  /** Reason it failed to launch (the process never started, so there is no exit code) */
  error?: string
}

/** One streamed output chunk pushed by the backend */
export interface WslcChunk {
  jobId: string
  stream: 'stdout' | 'stderr'
  text: string
}

export type WslcExit = WslcResult & { jobId: string }

/** The sentence shown when wslc cannot be located: state the next step, not a pile of errors */
export const WSLC_MISSING =
  'wslc is not available on this machine: install and enable WSL 3 (it ships wslc.exe), or set the AIRSHIP_WSLC_PATH environment variable to its full path.'

/* ---------------- command lines ---------------- */

/** `wslc list -a --format json`: includes stopped containers, one read gets them all */
export const listContainersArgs = (): string[] => ['list', '-a', '--format', 'json']

/** `wslc images --format json` */
export const listImagesArgs = (): string[] => ['images', '--format', 'json']

export type ContainerActionName = 'start' | 'stop' | 'restart' | 'remove'

/**
 * Container actions. An empty ID takes no step at all; removing a running container needs `-f`,
 * otherwise the engine refuses it with "container is running" (observed: WSLC_E_CONTAINER_IS_RUNNING).
 */
export function containerActionArgs(action: ContainerActionName, id: string, force = false): string[] {
  const target = id.trim()
  if (target.length === 0) throw new Error('Container ID must not be empty.')
  return action === 'remove' && force ? ['remove', '-f', target] : [action, target]
}

/** `wslc pull <reference>`: no -q — the trailing Status: line in the detailed output tells a fresh download from "already up to date" */
export function pullArgs(reference: string): string[] {
  return ['pull', requireReference(reference)]
}

/** `wslc rmi [-f] <reference>`: one reference per call — observed: with several, wslc stops at the first failure */
export function rmiArgs(reference: string, force = false): string[] {
  const target = requireReference(reference)
  return force ? ['rmi', '-f', target] : ['rmi', target]
}

function requireReference(reference: string): string {
  const trimmed = reference.trim()
  if (trimmed.length === 0) throw new Error('Image reference must not be empty.')
  return trimmed
}

/* ---------------- log requests ---------------- */

/** This line-count value means "all"; no `-n` is sent then */
export const ALL_LINES = 0

/** The choices the dropdown offers (array order = dropdown order; the last one is "All") */
export const TAIL_CHOICES: readonly number[] = [100, 200, 500, 1000, 2000, ALL_LINES]

export const DEFAULT_TAIL_LINES = 200

/** Anything larger only sends a meaningless number to the CLI */
export const MAX_TAIL_LINES = 100_000

/**
 * One log request. Two reading modes, one shape each: view mode carries a line count, live mode
 * carries a start point. Picking the wrong mode (live without a usable start point) is stopped at
 * the command-assembly step.
 */
export type LogQuery =
  | {
      follow: false
      containerRef: string
      /** How many trailing lines view mode asks for; 0 means all, and no -n is sent then */
      tailLines: number
      timestamps: boolean
    }
  | {
      follow: true
      containerRef: string
      timestamps: boolean
      /** Live-mode start point (Unix seconds): following requires it, otherwise wslc dumps the whole history */
      sinceEpochSeconds?: number
    }

export const tailLabel = (lines: number): string =>
  lines === ALL_LINES ? 'All' : `Last ${lines} lines`

/**
 * Assembles `logs [-f] [-t] [--since start] [-n lines] <container>`, fixed order.
 *
 * Illegal input is stopped here: observed, `wslc logs -n 0` / `-n abc` only returns 8 lines of
 * usage plus exit code 1 — worthless to the user.
 */
export function logsArgs(query: LogQuery): string[] {
  const reference = query.containerRef.trim()
  if (reference.length === 0) throw new Error('Container reference must not be empty.')

  const args = ['logs']
  if (query.follow) {
    const since = query.sinceEpochSeconds
    if (typeof since !== 'number' || !Number.isInteger(since) || since <= 0) {
      throw new Error('Live logs need a start point, otherwise the whole history would be dumped.')
    }
    args.push('-f')
    if (query.timestamps) args.push('-t')
    args.push('--since', String(since))
  } else {
    if (query.timestamps) args.push('-t')
    if (query.tailLines !== ALL_LINES) {
      if (
        !Number.isInteger(query.tailLines) ||
        query.tailLines < ALL_LINES ||
        query.tailLines > MAX_TAIL_LINES
      ) {
        throw new Error(`Log line count must be an integer between ${ALL_LINES} (meaning all) and ${MAX_TAIL_LINES}.`)
      }
      args.push('-n', String(query.tailLines))
    }
  }
  args.push(reference)
  return args
}

/** The start point (Unix seconds) at the moment "Live logs" is clicked */
export const nowEpochSeconds = (): number => Math.floor(Date.now() / 1000)

/* ---------------- spawning processes ---------------- */

let jobSeq = 0

/** Job ids must be unique within one app; the backend drops the record once the job ends */
export function nextJobId(kind: string): string {
  jobSeq += 1
  return `${kind}-${jobSeq}`
}

export interface WslcRunner {
  readonly api: AppApi
  /** Run to completion in one shot, get the exit code and the full text */
  run(args: string[]): Promise<WslcResult>
  /** Run in the background; output and completion flow back as events (the reply arrives at submission, not at wslc's exit) */
  start(jobId: string, args: string[]): Promise<unknown>
  kill(jobId: string): Promise<boolean>
}

export async function locateWslc(api: AppApi): Promise<string | null> {
  return api.backend.invoke<string | null>('locate')
}

export function makeRunner(api: AppApi): WslcRunner {
  return {
    api,
    run: (args) => api.backend.invoke<WslcResult>('run', { args }),
    start: (jobId, args) => api.backend.invoke('start', { jobId, args }),
    kill: (jobId) => api.backend.invoke<boolean>('kill', { jobId })
  }
}

/**
 * Recognize one message for a given job from the events the backend pushes (null when the
 * `method` does not match or there is no job id). All backend-initiated messages are wrapped in
 * `backend:event`; view layers should not each unwrap that shell themselves.
 */
export function jobEvent<T>(event: { kind: string; method?: string; payload?: unknown }, method: string): T | null {
  if (event.kind !== 'backend:event' || event.method !== method) return null
  const hit = event.payload as { jobId?: unknown }
  return typeof hit?.jobId === 'string' ? (event.payload as T) : null
}

/** Any non-zero exit becomes the cleaned-up human sentence (see the error cleaning in parse.ts) */
async function mustSucceed(runner: WslcRunner, args: string[], stdoutOf: (r: WslcResult) => string): Promise<string> {
  const result = await runner.run(args)
  if (result.code !== 0) throw new Error(cleanWslcError(result.stderr))
  return stdoutOf(result)
}

/** This machine's containers (stopped ones included) */
export async function loadContainers(runner: WslcRunner): Promise<RawContainer[]> {
  const stdout = await mustSucceed(runner, listContainersArgs(), (r) => r.stdout)
  return parseContainers(stdout)
}

/** This machine's images: one "repo:tag" is one row, and one image ID can span several rows */
export async function loadImages(runner: WslcRunner): Promise<RawImage[]> {
  const stdout = await mustSucceed(runner, listImagesArgs(), (r) => r.stdout)
  return parseImages(stdout)
}
