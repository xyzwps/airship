import { utilityProcess, type UtilityProcess } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import {
  PACKAGE_BACKEND_ENTRY,
  backendAbsent,
  backendExited,
  backendNoAnswer,
  backendNotReady,
  notRegistered
} from '@airship/contract'
import { backendEntryUnreadable } from '../messages'
import type { AppId, ShellEvent } from '@airship/contract'
import { packageFor } from './packageRegistry'
import { archiveEntryNames, readArchiveEntry } from './packageArchive'
import { appBaseDir, appCacheDir, appDataDir } from './paths'
import { log } from './logging'

/**
 * The backend program an app ships with: a Node script packed inside the
 * archive; the runtime forks it as a separate utilityProcess.
 *
 * Whether a backend exists is read from the **package shape**, not the
 * manifest: the archive root has a `backend.js` entry (the source project's
 * `src/backend.ts|js` is bundled into it by the packing pipeline by convention).
 *
 * Why not fork the path inside the package directly: fork needs a real file on
 * disk, and a package is a zip archive. So before starting, the archive-root
 * `backend.js` is written out to `~/.airship/data/<id>/backend/backend.cjs` —
 * a single file because the packing step already bundled everything it imports;
 * the shadow is named `.cjs` because the extension carries the CommonJS
 * declaration: in dev mode the landing spot sits inside the author's project
 * tree, where the project root's `"type": "module"` package.json applies, so a
 * `.js` would be loaded as ESM and the bundled `require` on its first line
 * would die immediately (reproduced on a real external project, 2026-11-24).
 * This on-disk copy is in the same family as the taskbar icon — a regenerable
 * derivative, not application data.
 *
 * This is the only conversation between the processes (pinned by hands-on
 * measurement of the format-1 sample):
 *   runtime → backend   `child.postMessage({ seq, method, payload })`
 *   backend → runtime   `process.parentPort.postMessage(…)`; parent side `child.on('message', data => …)`
 *                    — what the parent receives **is the payload itself**; the child's is wrapped
 *                      in `{ data }`. The asymmetry is measured, not a typo.
 *   The backend sends three kinds of message: `{ ready: true }` (first thing after boot),
 *                    `{ seq, ok, value | error }` (an answer),
 *                    `{ event: true, method, payload }` (a push, relayed as backend:event
 *                      only to the owning window)
 *
 * Its lifecycle follows the window: window closed, process reaped; external
 * programs it started are its own responsibility. A crash does not drag the
 * window down — in-flight calls get the backendExited sentence, and the next
 * invoke starts a fresh one.
 *
 * Identity and argument checks live in ipc.ts — like the settings channels,
 * when these handlers are reached the caller is assumed to have already been
 * verified ("can state its identity, method is a string"); "does it have a
 * backend" is judged by the package shape (see above), not by the gate.
 */

/** How long to wait for the backend to report ready; on timeout the process is reaped — never leave a "will never boot" mess behind */
export const READY_TIMEOUT_SECONDS = 10

/** Per-call answer deadline. todo-style apps answer in milliseconds; minutes would only bury the failure deeper */
export const INVOKE_TIMEOUT_SECONDS = 30

/** The locations handed to the backend process — the env trio; its data may only land under DATA/CACHE */
function backendEnv(id: AppId): NodeJS.ProcessEnv {
  return {
    ...process.env,
    AIRSHIP_APP_ID: id,
    AIRSHIP_DATA_DIR: appDataDir(id),
    AIRSHIP_CACHE_DIR: appCacheDir(id)
  }
}

/** Root of the backend program's landing spot on disk: `~/.airship/data/<id>/backend` */
export function backendRootDir(id: AppId): string {
  return join(appBaseDir(id), 'backend')
}

/**
 * The shadow's file name on disk: the archive entry is still `backend.js` (that
 * is the convention), but the extracted copy is renamed `.cjs` — the extension
 * carries the CommonJS declaration, so wherever it lands it is unaffected by
 * the `type` field of any surrounding package.json.
 */
const EXTRACTED_FILE = 'backend.cjs'

/**
 * Write the archive-root backend.js to disk and return its absolute path.
 *
 * The bytes are rewritten every time: the active-package table holds the one
 * truth, and the on-disk copy is merely its shadow — inspecting the content to
 * skip redundant writes would save trivial I/O and buy only the risk of "the
 * shadow drifts from the truth and nobody can tell".
 */
function extractBackend(archive: string, id: AppId): string {
  const raw = readArchiveEntry(archive, PACKAGE_BACKEND_ENTRY)
  if (raw === null) throw new Error(backendEntryUnreadable(id, PACKAGE_BACKEND_ENTRY))
  const target = join(backendRootDir(id), EXTRACTED_FILE)
  mkdirSync(join(backendRootDir(id)), { recursive: true })
  writeFileSync(target, Buffer.from(raw))
  log.info(id, 'backend program extracted to disk', { entry: PACKAGE_BACKEND_ENTRY })
  return target
}

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

interface LiveBackend {
  child: UtilityProcess
  /** New calls are accepted only after the backend reports ready; until then invoke awaits the same `starting` */
  ready: boolean
  pending: Map<number, Pending>
  /** Active-kill marker: separates "reaped by the runtime" from "it crashed itself" — only the latter logs the exit code */
  killing: boolean
}

/** Event delivery: injected by the main process, same route as setProcEmitter (backend:event goes only to the owning window) */
let emit: ((app: AppId, event: ShellEvent) => void) | null = null

export function setBackendEmitter(fn: (app: AppId, event: ShellEvent) => void): void {
  emit = fn
}

let seqCounter = 0

/**
 * Does this app ship a backend? Read the package shape — whether the archive
 * root has a `backend.js` entry. Entry names are listed without inflating
 * content (fflate's filter predicate): one central-directory scan, cheap.
 */
export function hasBackend(app: AppId): boolean {
  const pkg = packageFor(app)
  if (!pkg) return false
  return archiveEntryNames(pkg.archive).includes(PACKAGE_BACKEND_ENTRY)
}

/** The instance that is starting up (including waiting for ready): concurrent invokes of the same app share it — no double-fork */
const starting = new Map<AppId, Promise<LiveBackend>>()
/** The instance that is ready and running */
const live = new Map<AppId, LiveBackend>()

function killQuietly(child: UtilityProcess): void {
  try {
    void child.kill()
  } catch {
    /* already gone */
  }
}

function beginStart(app: AppId, wakeMethod: string): Promise<LiveBackend> {
  const pkg = packageFor(app)
  if (!pkg) return Promise.reject(new Error(notRegistered(app)))
  if (!hasBackend(app)) return Promise.reject(new Error(backendAbsent(app)))

  let file: string
  try {
    file = extractBackend(pkg.archive, app)
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)))
  }

  log.info(app, 'starting backend program', { entry: PACKAGE_BACKEND_ENTRY })
  let child: UtilityProcess
  try {
    child = utilityProcess.fork(file, [], { env: backendEnv(app), stdio: 'pipe' })
  } catch (e) {
    return Promise.reject(new Error(`backend program failed to start: ${e instanceof Error ? e.message : String(e)}`))
  }

  const be: LiveBackend = { child, ready: false, pending: new Map(), killing: false }
  live.set(app, be)

  return new Promise<LiveBackend>((resolve, reject) => {
    // Two independent settlement lines: `started` only decides "does the start
    // action end in failure" (timeout/crash before ready); `exited` handles
    // "this process is gone" — exiting after ready matters more for teardown
    // (reject all in-flight calls, evict from live). Sharing one flag with
    // `started` would treat a post-ready exit as "already settled" and leave
    // nobody to clean up.
    let started = false
    let exited = false

    /** Failure before ready: reap the process so this beginStart ends with a cause */
    const giveUp = (err: Error): void => {
      if (started || exited) return
      started = true
      clearTimeout(timer)
      be.killing = true
      if (live.get(app) === be) live.delete(app)
      killQuietly(child)
      reject(err)
    }
    const timer = setTimeout(
      () => giveUp(new Error(backendNotReady(app, READY_TIMEOUT_SECONDS))),
      READY_TIMEOUT_SECONDS * 1000
    )

    /** Process exit (crashed or killed): every in-flight call hears backendExited; if it exits before ready, the start itself ends the same way */
    const finish = (code: number | null): void => {
      if (exited) return
      exited = true
      clearTimeout(timer)
      if (live.get(app) === be) live.delete(app)
      for (const p of be.pending.values()) p.reject(new Error(backendExited(p.method)))
      be.pending.clear()
      // Event-task calls have no answer to wait for (they were acknowledged at
      // submit time) — this event lets the renderer side kill the in-flight work on the spot
      emit?.(app, { kind: 'backend:exited' })
      if (!started) {
        started = true
        reject(new Error(backendExited(wakeMethod)))
      }
      if (!be.killing) log.warn(app, 'backend program exited', { code })
    }

    // The backend process's voice goes into the runtime log: crash stacks and debug output are read from here
    const route = (stream: NodeJS.ReadableStream | null, level: 'info' | 'warn'): void => {
      if (!stream) return
      const decoder = new StringDecoder('utf8')
      stream.on('data', (buf: Buffer) => {
        const text = decoder.write(buf).trim()
        if (text) log[level](app, level === 'warn' ? `backend stderr: ${text}` : `backend stdout: ${text}`)
      })
    }
    route(child.stdout, 'info')
    route(child.stderr, 'warn')

    child.on('message', (data: unknown) => {
      const msg = (data ?? {}) as {
        ready?: boolean
        seq?: number
        ok?: boolean
        value?: unknown
        error?: unknown
        event?: boolean
        method?: unknown
        payload?: unknown
      }
      if (!be.ready) {
        // Any other message before ready is ignored: answering before reporting
        // ready is a backend bug — let it hit the timeout sentence instead
        if (msg.ready === true) {
          be.ready = true
          started = true
          clearTimeout(timer)
          resolve(be)
        }
        return
      }
      if (typeof msg.seq === 'number') {
        const p = be.pending.get(msg.seq)
        if (!p) return
        be.pending.delete(msg.seq)
        if (msg.ok === true) p.resolve(msg.value)
        else {
          p.reject(
            new Error(
              typeof msg.error === 'string'
                ? msg.error
                : `the backend answered failure without a reason (method: ${p.method})`
            )
          )
        }
        return
      }
      if (msg.event === true) {
        emit?.(app, { kind: 'backend:event', method: String(msg.method ?? ''), payload: msg.payload })
      }
    })

    child.on('error', (type, location) => {
      log.error(app, 'backend program fatal internal error', { type: String(type), location: String(location) })
    })

    child.on('exit', (code) => finish(code))
  })
}

export const backendHost = {
  /** Whether this package ships a backend (checked at window creation to decide pre-warming; judged by package shape, not manifest) */
  hasBackend,

  /**
   * Ensure the backend is running and wait for it to report ready; already
   * running / already starting both reuse the same instance — no double-fork.
   * If it cannot start, a human-readable cause is thrown: window pre-warming
   * only logs it, invoke rethrows it to the app as-is.
   * wakeMethod only shows up in the "crashed before ready" sentence: pre-warm passes 'wake', invoke hands over its own method name.
   */
  ensure(app: AppId, wakeMethod = 'wake'): Promise<LiveBackend> {
    const running = live.get(app)
    if (running?.ready) return Promise.resolve(running)
    const begun = starting.get(app)
    if (begun) return begun
    const promise = beginStart(app, wakeMethod)
    starting.set(app, promise)
    const clear = (): void => {
      if (starting.get(app) === promise) starting.delete(app)
    }
    promise.then(clear, clear)
    return promise
  },

  /** One request-answer round. Identity / arguments already validated by ipc.ts */
  async invoke(app: AppId, method: string, payload: unknown): Promise<unknown> {
    const be = await backendHost.ensure(app, method)
    const seq = ++seqCounter
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        be.pending.delete(seq)
        reject(new Error(backendNoAnswer(method, INVOKE_TIMEOUT_SECONDS)))
      }, INVOKE_TIMEOUT_SECONDS * 1000)
      be.pending.set(seq, {
        method,
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        }
      })
      be.child.postMessage({ seq, method, payload })
    })
  },

  /** The window closed: reap the backend running under it */
  kill(app: AppId): void {
    starting.delete(app)
    const be = live.get(app)
    if (!be) return
    be.killing = true
    live.delete(app)
    for (const p of be.pending.values()) p.reject(new Error(backendExited(p.method)))
    be.pending.clear()
    log.info(app, 'backend program closed with the window')
    killQuietly(be.child)
  },

  killAll(): void {
    for (const app of [...live.keys()]) backendHost.kill(app)
  },

  /** Test harness and diagnostics: does this app have a live backend right now */
  isRunning(app: AppId): boolean {
    return live.has(app)
  },

  /** Test harness: wipe process-level state (no bleed between test cases) */
  resetForTests(): void {
    backendHost.killAll()
    starting.clear()
  }
}
