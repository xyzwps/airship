/**
 * Reader's backend: shipped inside the package, started by the runtime as its own process.
 *
 * It exists by convention, not by manifest: the packaging pipeline compiles this file (together
 * with the `library/backendStore.ts` it imports) into `backend.js` at the package root, and the
 * runtime only starts a process when it sees that entry in the package.
 * Everything library-related lives here — the index, dedup, covers, progress, and the bytes of
 * the book bodies. All that remains on the renderer side are the two UIs, shelf and reader, so
 * the bridge no longer needs the fs surface.
 *
 * The wire and the rules (contract: the backend section of the airship docs):
 *   - the **first** thing after start is `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; reply `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - the data directory comes from `AIRSHIP_DATA_DIR` — the same directory the renderer side sees, old data stays put;
 *   - bytes cross the message plane as base64 (`range` for a slice, `cover` for one image); the renderer decodes once and hands off to foliate.
 *
 * If it dies the window keeps working: in-flight calls hear "The backend exited mid-flight",
 * and the next call spawns a fresh process.
 */

import { copyFile, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { handle, type LibraryIo } from './library/backendStore'

/** The message port from the runtime (utilityProcess) — Electron's types aren't here, so declare the shape we use */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const DATA_DIR = process.env.AIRSHIP_DATA_DIR ?? '.'
/** Library root: library/ under the data directory */
const LIBRARY_ROOT = join(DATA_DIR, 'library')

const view = (buf: Buffer): Uint8Array => new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)

/** The real-disk io: create parent directories before writing; a miss reads as null instead of throwing */
const io: LibraryIo = {
  libraryPath: (...segments) => join(LIBRARY_ROOT, ...segments),

  readBytes: async (path) => {
    try {
      return view(await readFile(path))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  },

  /** Only the slice we asked for: pulling a several-hundred-MB book fully into memory to read one section is not worth it */
  readRange: async (path, start, length) => {
    let fh: import('node:fs/promises').FileHandle | null = null
    try {
      fh = await open(path, 'r')
      const buf = Buffer.alloc(length)
      const { bytesRead } = await fh.read(buf, 0, length, start)
      return view(buf.subarray(0, bytesRead))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    } finally {
      await fh?.close().catch(() => undefined)
    }
  },

  writeBytes: async (path, data) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  },

  copyIn: async (source, target) => {
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
  },

  removeFile: (path) => rm(path, { force: true }),

  fileSize: async (path) => {
    try {
      const fh = await open(path, 'r')
      try {
        const st = await fh.stat()
        // A directory is not a file: an unreadable source file and a picked folder read as the same message
        return st.isFile() ? st.size : null
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }
  }
}

parent.on('message', (event) => {
  const { seq, method, payload } = event.data ?? {}
  void handle(String(method), payload, io)
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // The error sent back to the frontend is the plain words the user will read — never send a stack
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

parent.postMessage({ ready: true })
