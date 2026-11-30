/**
 * Dago's backend: shipped inside the package, spawned by the runtime as its own process.
 *
 * Its existence rides on a convention, not the manifest: the packaging pipeline compiles this
 * file (together with the `backendStore.ts` it imports) into the `backend.js` at the package root,
 * and the runtime only spawns a process when it finds that entry in the package.
 * All data handling lives here — the renderer keeps only dialogs and display, and the bridge has
 * no file surface.
 *
 * The wire and its rules (contract: the backend section of the airship docs):
 *   - the FIRST thing after start is `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; the reply is `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - the data directory comes from `AIRSHIP_DATA_DIR` — the same directory the renderer talks about, old data stays put.
 *
 * A crash never drags the window down: in-flight calls hear "backend program exited", and the next
 * call wakes a fresh process.
 */

import { mkdir, copyFile, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { handle, type BackendIo } from './backendStore'

/** The message port the runtime (utilityProcess) hands us — Electron's typings aren't here; declare the shape we use */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const DATA_DIR = process.env.AIRSHIP_DATA_DIR ?? '.'

/** The real-disk io: create the parent dir before writing, report the reason when a read fails */
const io: BackendIo = {
  dataPath: (name) => join(DATA_DIR, name),

  readText: async (path) => {
    try {
      return await readFile(path, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  },

  writeText: async (path, text) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text, 'utf8')
  },

  copyFile: async (source, target) => {
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
  },

  removeFile: (path) => unlink(path)
}

parent.on('message', (event) => {
  const { seq, method, payload } = event.data ?? {}
  void handle(String(method), payload, io)
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // The error sent back to the frontend is plain speech meant to be shown to the user — never a stack trace
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

parent.postMessage({ ready: true })
