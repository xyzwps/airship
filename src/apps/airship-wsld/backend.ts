/**
 * The backend that ships with the wsld app: this file finds and spawns the wslc executable on its
 * own — the runtime does not know about it.
 *
 * It is the bundled `backend.js` inside the package archive (the packaging pipeline bundles this
 * file to the package root); the runtime only starts it as a Node process and feeds calls in;
 * `child_process` along this line is an ordinary capability, not a privilege.
 *
 * The wire and its rules (contract: the backend section of the airship docs):
 *   - the **first thing** after startup is to send `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; the reply is `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - work that must stream to the UI is pushed proactively via `{ event: true, method, payload }` —
 *     `invoke` waits 30 seconds for a reply, and `logs -f` follows logs indefinitely, so `start`
 *     replies at submission while output and completion travel as `job:chunk` / `job:exit`.
 *
 * Finding wslc is knowledge about this machine; try three sources in order: the
 * `AIRSHIP_WSLC_PATH` environment variable (tooling and development) → `wslc.exe` on PATH → the
 * default WSL 3 install location `%ProgramFiles%\WSL\wslc.exe`.
 * Not found returns null: the UI then reads out "wslc is not available on this machine", and the
 * compose page can still assemble commands.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

/** The message port runtime (utilityProcess) gives this process — Electron's typings are not here, so declare the shape we use */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

interface Incoming {
  seq?: number
  method?: string
  payload?: unknown
}

interface JobPayload {
  jobId?: unknown
  args?: unknown
}

interface RunResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const ENV_KEY = 'AIRSHIP_WSLC_PATH'
const MAX_BUFFER = 8 * 1024 * 1024

const jobs = new Map<string, ChildProcessWithoutNullStreams>()
let cached: string | null = null
let searched = false

function isFile(p: string): boolean {
  try {
    return existsSync(p) && statSync(p).isFile()
  } catch {
    return false
  }
}

/** Look for the executable on PATH; an unreadable entry is skipped rather than failing the whole discovery */
function fromPath(): string | null {
  const name = process.platform === 'win32' ? 'wslc.exe' : 'wslc'
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    if (dir && isFile(join(dir, name))) return join(dir, name)
  }
  return null
}

/** The discovery result stays in the process: rescanning PATH for every command is latency for nothing */
function locate(force = false): string | null {
  if (searched && !force) return cached
  searched = true
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
  cached = [
    process.env[ENV_KEY] ?? null,
    fromPath(),
    join(programFiles, 'WSL', 'wslc.exe')
  ].find((c): c is string => !!c && isFile(c)) ?? null
  return cached
}

function needExe(): string {
  const exe = locate()
  // The full guidance sentence belongs to the UI (WSLC_MISSING in cli.ts): here only a short reason for calls that slip through
  if (!exe) throw new Error(`wslc not found: install WSL 3, or set the ${ENV_KEY} environment variable to its full path`)
  return exe
}

function push(method: string, payload: unknown): void {
  parent.postMessage({ event: true, method, payload })
}

function argsOf(payload: unknown): string[] {
  const raw = (payload ?? {}) as JobPayload
  return Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : []
}

function jobIdOf(payload: unknown): string {
  return String((payload as JobPayload)?.jobId ?? '')
}

/** Run to completion: lists, details, fetching a few log lines — the reply waits for the full output */
function run(args: string[]): Promise<RunResult> {
  const exe = needExe()
  return new Promise<RunResult>((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(exe, args, { windowsHide: true, env: process.env }) as ChildProcessWithoutNullStreams
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
      return
    }
    const decOut = new StringDecoder('utf8')
    const decErr = new StringDecoder('utf8')
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (b: Buffer) => {
      if (stdout.length < MAX_BUFFER) stdout += decOut.write(b)
    })
    child.stderr.on('data', (b: Buffer) => {
      if (stderr.length < MAX_BUFFER) stderr += decErr.write(b)
    })
    child.on('error', reject)
    child.on('close', (code, signal) => {
      stdout += decOut.end()
      stderr += decErr.end()
      resolve({ code, signal, stdout, stderr })
    })
  })
}

/** Streaming job: replies at submission; output and completion are pushed back to this window via job:chunk / job:exit */
function start(jobId: string, args: string[]): { jobId: string } {
  if (jobs.has(jobId)) throw new Error(`job ${jobId} is still running`)
  const exe = needExe()
  const child = spawn(exe, args, { windowsHide: true, env: process.env }) as ChildProcessWithoutNullStreams
  jobs.set(jobId, child)

  const decOut = new StringDecoder('utf8')
  const decErr = new StringDecoder('utf8')
  let stdout = ''
  let stderr = ''
  // The full text is buffered alongside (also capped): after exit the UI needs the error sentence from stderr and should not wait on another stream
  child.stdout.on('data', (b: Buffer) => {
    const text = decOut.write(b)
    if (stdout.length < MAX_BUFFER) stdout += text
    push('job:chunk', { jobId, stream: 'stdout', text })
  })
  child.stderr.on('data', (b: Buffer) => {
    const text = decErr.write(b)
    if (stderr.length < MAX_BUFFER) stderr += text
    push('job:chunk', { jobId, stream: 'stderr', text })
  })
  child.on('error', (err) => {
    jobs.delete(jobId)
    push('job:exit', { jobId, code: null, signal: null, stdout: '', stderr: '', error: `failed to launch ${exe}: ${String(err)}` })
  })
  child.on('close', (code, signal) => {
    // Flush any half a multibyte character left in the decoders first, or the error sentence loses its tail
    const tailOut = decOut.end()
    const tailErr = decErr.end()
    if (tailOut) push('job:chunk', { jobId, stream: 'stdout', text: tailOut })
    if (tailErr) push('job:chunk', { jobId, stream: 'stderr', text: tailErr })
    stdout += tailOut
    stderr += tailErr
    jobs.delete(jobId)
    push('job:exit', { jobId, code, signal, stdout, stderr })
  })
  return { jobId }
}

function kill(jobId: string): boolean {
  const child = jobs.get(jobId)
  if (!child) return false
  return child.kill('SIGKILL')
}

/** Pack up the wslc children before the backend process itself exits: utilityProcess.kill only kills this layer */
function killAll(): number {
  let n = 0
  for (const child of jobs.values()) {
    try {
      if (child.kill('SIGKILL')) n++
    } catch {
      /* already gone */
    }
  }
  jobs.clear()
  return n
}

/** The two header lines: whether wslc is there and what version it reports */
async function status(): Promise<{ found: boolean; exe: string | null; version: string | null }> {
  const exe = locate(true)
  if (!exe) return { found: false, exe: null, version: null }
  const res = await run(['--version']).catch(() => null)
  const line = (res?.stdout ?? '').split('\n').map((l) => l.trim()).find((l) => l.length > 0)
  return { found: true, exe, version: line ?? null }
}

function handle(method: string, payload: unknown): unknown {
  if (method === 'status') return status()
  if (method === 'locate') return locate(true)
  if (method === 'run') return run(argsOf(payload))
  if (method === 'start') return start(jobIdOf(payload), argsOf(payload))
  if (method === 'kill') return kill(jobIdOf(payload))
  if (method === 'killAll') return killAll()
  throw new Error(`unrecognized backend method: ${method}`)
}

parent.on('message', (event: { data?: Incoming }) => {
  const { seq, method, payload } = event.data ?? {}
  void Promise.resolve(handle(String(method), payload))
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // The error sent back to the front end is the human sentence meant for the user — never a stack trace
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

process.on('exit', killAll)
process.on('SIGTERM', () => {
  killAll()
  process.exit(0)
})

parent.postMessage({ ready: true })
