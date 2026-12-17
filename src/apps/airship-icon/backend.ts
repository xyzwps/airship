/**
 * Icon Helper's backend: shipped inside the package, spawned by the runtime as its own process.
 *
 * Its existence rides on a convention, not the manifest: the packaging pipeline compiles this file
 * (together with the `backendStore.ts` it imports) into the `backend.js` at the package root, and
 * the runtime only spawns a process when it finds that entry. Disk work is just two things — read
 * the picked SVG into bytes, write the computed icon to the save-dialog's target — which is why the
 * bridge no longer needs an fs surface.
 *
 * The wire and its rules (contract: the backend section of the airship docs):
 *   - the FIRST thing after start is `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; the reply is `{ seq, ok: true, value }` or `{ seq, ok: false, error }`.
 *
 * A crash never drags the window down: in-flight calls hear "backend program exited", and the next
 * call wakes a fresh process.
 */

import { mkdir, open, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { handle, type BackendIo } from './backendStore'

/** The message port the runtime (utilityProcess) hands us — Electron's typings aren't here; declare the shape we use */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort

/** The real-disk io: create the parent dir before writing; a failed read yields null instead of throwing */
const io: BackendIo = {
  readBytes: async (path) => {
    try {
      const fh = await open(path, 'r')
      try {
        const st = await fh.stat()
        // A directory is not a file: picking a folder and failing to read get the same sentence
        if (!st.isFile()) return null
        return view(await fh.readFile())
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }
  },

  writeBytes: async (path, data) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }
}

function view(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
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
