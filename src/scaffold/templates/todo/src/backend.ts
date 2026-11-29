/**
 * The backend of __APP_NAME__: shipped inside the package, started by the runtime as its own process.
 *
 * Its presence is convention, not manifest: the packing pipeline compiles this file into
 * backend.js at the package root, and the runtime starts a process only when that entry is in
 * the package. Delete this file and the app has no backend.
 * A complex app may organize directories underneath this file — all imports compile into the same one.
 *
 * The wire and the rules (contract: the backend section of the airship docs):
 *   - as the **very first thing** after startup, send `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; reply `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - the data directory comes from `AIRSHIP_DATA_DIR` — only this app's own corner of disk, and uninstalling does not delete it.
 *
 * A crash never drags the window down: in-flight calls hear "the backend process exited mid-flight",
 * and the next call starts a fresh process.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Item {
  id: number
  text: string
  done: boolean
}

/** The message port given by the runtime (utilityProcess) — Electron's typings are not a template dependency, so declare just enough shape here */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: { text?: string; id?: number } } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const FILE = join(process.env.AIRSHIP_DATA_DIR ?? '.', 'todos.json')

function load(): Item[] {
  if (!existsSync(FILE)) return []
  return JSON.parse(readFileSync(FILE, 'utf8')) as Item[]
}

function save(items: Item[]): void {
  mkdirSync(join(FILE, '..'), { recursive: true })
  writeFileSync(FILE, `${JSON.stringify(items, null, 2)}\n`, 'utf8')
}

const handlers: Record<string, (payload?: { text?: string; id?: number }) => unknown> = {
  list: () => load(),
  add: (payload) => {
    const text = String(payload?.text ?? '').trim()
    if (text === '') throw new Error('Cannot add an empty todo')
    const items = load()
    const item: Item = { id: items.reduce((max, t) => Math.max(max, t.id), 0) + 1, text, done: false }
    items.push(item)
    save(items)
    return item
  },
  toggle: (payload) => {
    const items = load()
    const item = items.find((t) => t.id === payload?.id)
    if (!item) throw new Error('No such todo')
    item.done = !item.done
    save(items)
    return item
  },
  remove: (payload) => {
    const items = load()
    const kept = items.filter((t) => t.id !== payload?.id)
    if (kept.length === items.length) throw new Error('No such todo')
    save(kept)
    return kept
  }
}

parent.on('message', (event) => {
  const { seq, method, payload } = event.data ?? {}
  try {
    const handler = method ? handlers[method] : undefined
    if (!handler) throw new Error(`Method the backend does not know: ${method}`)
    parent.postMessage({ seq, ok: true, value: handler(payload) })
  } catch (e) {
    // The error sent back to the frontend is the plain-language sentence the user will hear — never a stack trace
    parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
  }
})

parent.postMessage({ ready: true })
