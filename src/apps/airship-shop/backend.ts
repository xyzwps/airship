import { homedir } from 'node:os'
import { join } from 'node:path'
import { handle } from './backendCore'
import type { BackendEnv } from './tapOps'

interface ParentPort {
  on(
    event: 'message',
    handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown; detachAck?: number; ok?: boolean; error?: unknown } }) => void
  ): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const DATA_DIR = process.env.AIRSHIP_DATA_DIR ?? '.'
const CACHE_DIR = process.env.AIRSHIP_CACHE_DIR ?? join(DATA_DIR, 'cache')
const HOME = process.env.AIRSHIP_HOME && process.env.AIRSHIP_HOME !== '' ? process.env.AIRSHIP_HOME : join(homedir(), '.airship')

const detachPending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>()
let detachSeq = 0

/**
 * Utility processes cannot spawn children that outlive the app on Windows (they sit in the
 * app's job object), so detached helpers are spawned by the main process on our behalf.
 */
function spawnDetached(scriptFile: string, specFile: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = ++detachSeq
    const timer = setTimeout(() => {
      detachPending.delete(id)
      reject(new Error('timed out waiting for the main process to start the background helper'))
    }, 15_000)
    detachPending.set(id, {
      resolve: () => {
        clearTimeout(timer)
        resolve()
      },
      reject: (error) => {
        clearTimeout(timer)
        reject(error)
      }
    })
    parent.postMessage({ detach: { id, script: scriptFile, spec: specFile } })
  })
}

const env: BackendEnv = { cacheDir: CACHE_DIR, home: HOME, spawnDetached }

parent.on('message', (event) => {
  const data = event.data ?? {}
  if (typeof data.detachAck === 'number') {
    const pending = detachPending.get(data.detachAck)
    if (pending) {
      detachPending.delete(data.detachAck)
      if (data.ok === true) pending.resolve()
      else pending.reject(new Error(typeof data.error === 'string' ? data.error : 'could not start the background helper'))
    }
    return
  }
  const { seq, method, payload } = data
  if (seq === undefined || method === undefined) return
  void handle(String(method), payload, env)
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

parent.postMessage({ ready: true })
