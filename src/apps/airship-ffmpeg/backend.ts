/**
 * The FFmpeg app's own backend: this file finds and launches the ffmpeg executable itself; the runtime does not know it.
 *
 * It ships inside the package as `backend.js` (the pack pipeline bundles this file to the package root);
 * the runtime only starts it as a Node process and feeds calls in; `child_process` on this line is an
 * ordinary capability, not a privilege.
 *
 * The wire and its rules (contract in the airship docs' backend section):
 *   - The FIRST thing after start is `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; the reply is `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - work that must stream to the UI pushes actively via `{ event: true, method, payload }` — `invoke` waits
 *     only 30 s for a reply while transcoding easily runs tens of minutes, so `start` answers on submission
 *     and completion arrives as a `job:exit` event.
 *
 * Finding ffmpeg is knowledge about this machine; four sources are tried in order: the
 * `AIRSHIP_FFMPEG_PATH` environment variable (harness and development) → `ffmpeg.exe` on PATH →
 * the path python's imageio_ffmpeg reports → the static exe under known python install roots.
 * When nothing is found it returns null: the UI then reads "ffmpeg unavailable", and handing the command
 * line to the user verbatim remains a viable path.
 *
 * Besides the process verbs, this backend also touches disk for the UI (`stat` / `head` / `copy` / `remove` / `list`):
 * the rules live in `backendStore.ts`; this file only provides the node implementation — the renderer never
 * touches fs, and paths are assembled by this app itself.
 */

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { copyFile as nodeCopy, mkdir, open, readdir, rm, stat as statPath } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { handleFile, isFileMethod, type BackendIo } from './backendStore'

/** The message port runtime (utilityProcess) gives us — Electron's typing is not here; declare the shape we need */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

/** One call's exchange: { seq, method, payload }; payload is interpreted by each method itself */
interface Incoming {
  seq?: number
  method?: string
  payload?: unknown
}

interface RunResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const ENV_KEY = 'AIRSHIP_FFMPEG_PATH'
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

/** Look for the same-named executable on PATH; an unreadable entry is skipped rather than failing the whole discovery */
function fromPath(): string | null {
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    if (dir && isFile(join(dir, name))) return join(dir, name)
  }
  return null
}

function looksLikeFfmpeg(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith('ffmpeg') && (lower.endsWith('.exe') || !lower.includes('.'))
}

/** Feel around several python install roots for imageio_ffmpeg's static exe */
function fromImageio(): string | null {
  const roots = [
    process.env.APPDATA ? join(process.env.APPDATA, 'Python') : null,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Python') : null,
    'C:\\Python313',
    'C:\\Python312',
    'C:\\Python311'
  ].filter((r): r is string => Boolean(r))

  for (const root of roots) {
    let pythons: string[] = []
    try {
      pythons = readdirSync(root)
    } catch {
      continue
    }
    for (const py of pythons) {
      // Two install layouts: %APPDATA%/Python/Python313/site-packages and <install dir>/Lib/site-packages
      for (const dir of [
        join(root, py, 'site-packages', 'imageio_ffmpeg', 'binaries'),
        join(root, py, 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries')
      ]) {
        let files: string[] = []
        try {
          files = readdirSync(dir)
        } catch {
          continue
        }
        const hit = files.filter(looksLikeFfmpeg).sort().pop()
        if (hit && isFile(join(dir, hit))) return join(dir, hit)
      }
    }
  }
  return null
}

/** Ask imageio_ffmpeg for its own path — most accurate, but python must be on PATH */
function fromPythonModule(): string | null {
  for (const py of ['python', 'python3', 'py']) {
    try {
      const res = spawnSync(py, ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], {
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true
      })
      const out = (res.stdout ?? '').trim()
      if (res.status === 0 && out && isFile(out)) return out
    } catch {
      /* No such interpreter — try the next one */
    }
  }
  return null
}

/** Discovery stays cached in the process: re-scanning PATH and the python roots on every call would make the UI wait on every question */
function locate(force = false): string | null {
  if (searched && !force) return cached
  searched = true
  cached = [process.env[ENV_KEY] ?? null, fromPath(), fromPythonModule(), fromImageio()].find(
    (c): c is string => !!c && isFile(c)
  ) ?? null
  return cached
}

function needExe(): string {
  const exe = locate()
  if (!exe) throw new Error(`ffmpeg not found: install one, or set the environment variable ${ENV_KEY} to its full path`)
  return exe
}

function push(method: string, payload: unknown): void {
  parent.postMessage({ event: true, method, payload })
}

function argsOf(payload: unknown): string[] {
  const raw = (payload ?? {}) as { args?: unknown }
  return Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : []
}

/** Real-disk io: the file verbs' rules are in backendStore.ts; this is just the node:fs implementation */
const fileIo: BackendIo = {
  stat: async (path) => {
    try {
      const st = await statPath(path)
      return { size: st.size, isDirectory: st.isDirectory() }
    } catch {
      return null
    }
  },

  readRange: async (path, start, length) => {
    try {
      const fh = await open(path, 'r')
      try {
        const buf = Buffer.alloc(length)
        const { bytesRead } = await fh.read(buf, 0, length, start)
        return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead)
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }
  },

  copy: async (source, target) => {
    await mkdir(dirname(target), { recursive: true })
    await nodeCopy(source, target)
  },

  remove: (path) => rm(path, { force: true }),

  list: async (path) => {
    try {
      const st = await statPath(path)
      return st.isDirectory() ? await readdir(path) : null
    } catch {
      return null
    }
  }
}

/** One-shot runs: probing, subtitle extraction, the 60-second preview — the reply waits for full output */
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

/** Streaming job: answers at submit time; progress and completion are pushed back to this window via job:chunk / job:exit */
function start(jobId: string, args: string[]): { jobId: string } {
  if (jobs.has(jobId)) throw new Error(`Job ${jobId} is still running`)
  const exe = needExe()
  const child = spawn(exe, args, { windowsHide: true, env: process.env }) as ChildProcessWithoutNullStreams
  jobs.set(jobId, child)

  const decOut = new StringDecoder('utf8')
  const decErr = new StringDecoder('utf8')
  child.stdout.on('data', (b: Buffer) => push('job:chunk', { jobId, stream: 'stdout', text: decOut.write(b) }))
  child.stderr.on('data', (b: Buffer) => push('job:chunk', { jobId, stream: 'stderr', text: decErr.write(b) }))
  child.on('error', (err) => {
    jobs.delete(jobId)
    push('job:exit', { jobId, code: null, signal: null, error: `Failed to start ${exe}: ${String(err)}` })
  })
  child.on('close', (code, signal) => {
    // Flush the half-formed multi-byte tail still sitting in the decoder, or the error lines lose their end
    const tail = decErr.end()
    if (tail) push('job:chunk', { jobId, stream: 'stderr', text: tail })
    jobs.delete(jobId)
    push('job:exit', { jobId, code, signal })
  })
  return { jobId }
}

function kill(jobId: string): boolean {
  const child = jobs.get(jobId)
  if (!child) return false
  // SIGKILL takes it directly: stopping a half-run transcode should not wait for it to wrap up
  return child.kill('SIGKILL')
}

/** The backend process takes its ffmpegs with it before exiting: utilityProcess.kill only kills this layer */
function killAll(): number {
  let n = 0
  for (const child of jobs.values()) {
    try {
      if (child.kill('SIGKILL')) n++
    } catch {
      /* Already gone */
    }
  }
  jobs.clear()
  return n
}

function handle(method: string, payload: unknown): unknown {
  if (isFileMethod(method)) return handleFile(method, payload, fileIo)
  if (method === 'locate') return locate(true)
  if (method === 'run') return run(argsOf(payload))
  if (method === 'start') return start(String((payload as { jobId?: unknown })?.jobId ?? ''), argsOf(payload))
  if (method === 'kill') return kill(String((payload as { jobId?: unknown })?.jobId ?? ''))
  if (method === 'killAll') return killAll()
  throw new Error(`Unknown backend method: ${method}`)
}

parent.on('message', (event: { data?: Incoming }) => {
  const { seq, method, payload } = event.data ?? {}
  void Promise.resolve(handle(String(method), payload))
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // The error back to the front end is the plain language a user is meant to read — never a stack
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

process.on('exit', killAll)
process.on('SIGTERM', () => {
  killAll()
  process.exit(0)
})

parent.postMessage({ ready: true })
