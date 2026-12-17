/**
 * The canvas editor's backend: shipped inside the package, started by the runtime as its own process.
 *
 * It exists by convention, not through the manifest: the packaging pipeline compiles this file
 * (together with the `backendStore.ts` it imports) into that `backend.js` at the package root,
 * and the runtime only spawns a process when it sees that entry inside the package.
 * Everything that touches the disk lives here — export writes, picked files, storing font copies;
 * the render side is left with the canvas and the dialogs, so the bridge no longer needs an fs face.
 *
 * The wire and its rules (contract: the backend section of the airship docs):
 *   - the **first thing** after start-up is sending `{ ready: true }`; only then does the runtime
 *     feed calls in;
 *   - the runtime sends `{ seq, method, payload }`, the reply is `{ seq, ok: true, value }`
 *     or `{ seq, ok: false, error }`;
 *   - the data directory comes from `AIRSHIP_DATA_DIR` — the same directory the render side is
 *     told about, so font copies stay put.
 *
 * Its crash does not drag the window down: calls in flight hear 「后端程序中途退出」 (the runtime's
 * own wording), and the next call brings up a fresh process.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { handle, type BackendIo } from './backendStore'

/** The message port runtime (utilityProcess) hands over — Electron's typings are not in scope here, so declare the shape we need */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const DATA_DIR = process.env.AIRSHIP_DATA_DIR ?? '.'

/** The real on-disk io: create the parent directory before writing, and return null rather than throwing when a read fails */
const io: BackendIo = {
  dataPath: (name) => join(DATA_DIR, name),

  readBytes: async (path) => {
    try {
      const buf = await readFile(path)
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  },

  writeBytes: async (path, data) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }
}

parent.on('message', (event) => {
  const { seq, method, payload } = event.data ?? {}
  void handle(String(method), payload, io)
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // the error we hand back to the front end is plain speech meant to be read aloud — never a stack trace

      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

parent.postMessage({ ready: true })
