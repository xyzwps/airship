import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import WsldApp from '../WsldApp'
import { TestAirship, type BackendCtl } from '@airship/sdk/testing'
import { mountUi, type Mount } from '@airship/sdk/testing'
import type { AppApi } from '@airship/contract'
import type { WslcResult } from '../cli'

/**
 * Shared harness for the wsld tests.
 *
 * Every external fact is orchestrated by the TestAirship backend stand-in: `locate` decides "does this machine have wslc",
 * `run` answers the one-shot calls, `start` + `ctl` decide when a streaming job ends and what it emits.
 * Assertions land only on observable outcomes: UI text, the command lines really emitted in `commands(fake)`, the event stream.
 */

export const WSLC_EXE = 'C:/fake/wslc.exe'

/** One submission of a streaming job (the one the backend receives) */
export interface JobCall {
  jobId: string
  args: string[]
}

/** A streaming job in the test's hands: push a chunk to this window / report one exit (no result means a clean exit) */
export interface JobCtl {
  chunk(stream: 'stdout' | 'stderr', text: string): void
  exit(result?: { code?: number | null; signal?: string | null; stdout?: string; stderr?: string }): void
}

export interface FakeSetup {
  /** Answers for one-shot calls; absent means a clean exit */
  run?: (args: string[]) => Partial<WslcResult>
  /** Streaming jobs: the test drives chunk and exit through ctl */
  start?: (call: JobCall, ctl: JobCtl) => void
  /** Pass null when this machine has no wslc; present by default */
  wslc?: string | null
  confirm?: boolean
}

export function makeFake(setup: FakeSetup = {}): TestAirship {
  const exe = setup.wslc === undefined ? WSLC_EXE : setup.wslc
  /** Still-running streaming jobs: kill must settle them like the real backend, otherwise the UI's "cancelled/stopped" sentence cannot be shown */
  const live = new Map<string, JobCtl>()
  return new TestAirship({
    id: 'airship-wsld',
    backend: (method, payload, ctl: BackendCtl) => {
      const call = (payload ?? {}) as { jobId?: unknown; args?: unknown }
      const args = Array.isArray(call.args) ? (call.args as string[]) : []
      const jobId = String(call.jobId ?? '')
      if (method === 'locate') return exe
      if (method === 'status') {
        return { found: exe !== null, exe, version: exe === null ? null : 'UnifiedContainer 0.1.0' }
      }
      if (method === 'run') return { code: 0, signal: null, stdout: '', stderr: '', ...(setup.run?.(args) ?? {}) }
      if (method === 'start') {
        const job: JobCtl = {
          chunk: (stream, text) => ctl.event('job:chunk', { jobId, stream, text }),
          exit: (result = {}) => {
            live.delete(jobId)
            const done = { code: 0, signal: null, stdout: '', stderr: '', ...result }
            ctl.event('job:exit', { jobId, ...done })
          }
        }
        live.set(jobId, job)
        setup.start?.({ jobId, args }, job)
        return { jobId }
      }
      if (method === 'kill') {
        const job = live.get(jobId)
        if (!job) return false
        job.exit({ code: null, signal: 'SIGKILL' })
        return true
      }
      if (method === 'killAll') {
        const n = live.size
        for (const job of live.values()) job.exit({ code: null, signal: 'SIGKILL' })
        return n
      }
      throw new Error(`Backend method the harness does not recognize: ${method}`)
    }
  })
}

const mounted: Mount[] = []

export async function mountWsld(fake: TestAirship, confirm = true): Promise<Mount> {
  const m = await mountUi(<WsldApp api={appApiOf(fake)} />, { fake, confirm })
  mounted.push(m)
  return m
}

/** Unmount every opened window: leftover DOM from the previous test makes this test's UI queries bind to the wrong node */
export function unmountAll(): void {
  while (mounted.length > 0) mounted.pop()?.unmount()
}

/**
 * Assemble the AppApi the application really receives.
 *
 * The stand-in's `.api` spreads the instance into a plain object, so prototype methods (on / paths / theme) get lost,
 * while wsld subscribes to events pushed by the backend — hence these three are wired back here, semantics still decided by the stand-in itself.
 */
export function appApiOf(fake: TestAirship): AppApi {
  return {
    ...fake.api,
    on: (listener) => fake.on(listener),
    paths: () => fake.paths(),
    theme: () => fake.theme()
  }
}

/** Tap by data-test: it separates buttons that share the same text (the row's "Start" and the detail header's "Start").
 * The press goes through the harness — a shared tab switches on mousedown plus focus, so a bare click reads as nothing. */
export async function tap(m: Mount, name: string): Promise<void> {
  const el = m.field(name)
  if (!el) throw new Error(`No control named "${name}" found on screen`)
  await m.pressIn(`[data-test="${name}"]`)
}

/** Record the confirm dialog's question and answer it with the test's chosen verdict */
export function askConfirm(answer: boolean): string[] {
  const asked: string[] = []
  Object.defineProperty(globalThis, 'confirm', {
    configurable: true,
    writable: true,
    value: (message?: string) => {
      asked.push(String(message ?? ''))
      return answer
    }
  })
  return asked
}

/** The command lines actually emitted, shaped like `wslc list -a --format json`; the booklets may quote command lines — that is the system boundary */
export function commands(fake: TestAirship): string[] {
  return fake.backendCalls
    .filter((call) => call.method === 'run' || call.method === 'start')
    .map((call) => `wslc ${((call.payload as { args?: string[] })?.args ?? []).join(' ')}`)
}

export function countOf(fake: TestAirship, needle: string): number {
  return commands(fake).filter((line) => line.includes(needle)).length
}

/* ---------------- real samples ---------------- */

/**
 * Real wslc 3.0.1 output, kept in this directory's fixtures/ beside the tests.
 * Parsing assertions always consume these samples instead of hand-made fake JSON — what must be pinned is that a real output re-laid-out still parses.
 */
export const sample = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8')

export const listRunning = (): string => sample('wslc-list-running.ndjson')
export const listExited = (): string => sample('wslc-list-exited.ndjson')
export const listEmpty = (): string => sample('wslc-list-empty.ndjson')
export const listPorts = (): string => sample('wslc-list-ports.ndjson')
export const imagesNdjson = (): string => sample('wslc-images.ndjson')
export const imagesUntagged = (): string => sample('wslc-images-untagged.ndjson')
export const logsPlain = (): string => sample('wslc-logs.txt')
export const logsStamped = (): string => sample('wslc-logs-timestamps.txt')
export const logsNotFound = (): string => sample('wslc-logs-not-found.txt')
export const logsUsage = (): string => sample('wslc-logs-usage-error.txt')
export const pullNew = (): string => sample('wslc-pull-new.txt')
export const pullUpToDate = (): string => sample('wslc-pull-uptodate.txt')

/** Split an NDJSON sample into rows (real field shapes; say which cell you changed yourself) */
export function rows(text: string): Record<string, unknown>[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

export const ndjson = (list: readonly Record<string, unknown>[]): string =>
  list.map((row) => JSON.stringify(row)).join('\n')

/**
 * Two containers: one running, one stopped — fields copied wholesale from the real samples, only identifiers and states swapped.
 * Each real sample holds a single line, not enough for judgments like ordering that need two or more.
 */
export function twoContainers(): string {
  const [running] = rows(listRunning())
  const [exited] = rows(listExited())
  if (!running || !exited) throw new Error('The real sample yields no container row')
  return ndjson([
    { ...running, ID: 'bbbb22222222', Names: 'zeta', State: 'running', Status: 'Up Less than a second' },
    {
      ...exited,
      ID: 'aaaa11111111',
      Names: '/alpha',
      State: 'exited',
      Status: 'Exited (0) 2 minutes ago',
      Image: 'docker.1ms.run/library/hello-world:latest'
    }
  ])
}

/** One image ID carrying two tags: derived from the two lines in the real sample */
export function twoTags(): string {
  const [busy] = rows(imagesNdjson())
  if (!busy) throw new Error('The real sample yields no image row')
  return ndjson([
    { ...busy, Tag: 'latest' },
    { ...busy, Tag: 'backup' },
    { ...busy, ID: 'e2ac70e7319a', Repository: 'docker.1ms.run/library/hello-world', Tag: 'latest', Containers: '0' }
  ])
}
