/**
 * The S3 backend: shipped inside the package, started by the runtime as its own process.
 *
 * Its existence is a convention, not a manifest field: the packing pipeline compiles
 * this file (together with the `backendStore.ts` it imports) into the `backend.js`
 * entry at the package root, and the runtime only starts a process when it sees that
 * entry in the package. All networking and file work happens here — the renderer is
 * left with forms, lists, and progress bars: every request and every byte passes
 * through this backend, so the window neither sends requests nor touches disk.
 *
 * Wire and rules (contract: the backend section of the airship docs):
 *   - the **first thing** after start is `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; the answer is `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - upload/download answer first and work later: progress and outcome are pushed actively via `{ event: true, method, payload }`.
 *
 * Its crash does not drag the window down: in-flight calls hear "the backend process
 * exited mid-flight", transfers in progress are marked failed on the spot via the
 * `backend:exited` event; the next call spawns a fresh process.
 */

import { mkdir, open, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { handle, type BackendIo, type Sink } from './backendStore'

/** The message port runtime (utilityProcess) gives us — Electron's own types are not
 *  imported here; declare the shape we use */
interface ParentPort {
  on(
    event: 'message',
    handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void
  ): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort

/** Push an event actively: runtime turns it into a backend:event only this app's window receives */
function emit(method: string, payload?: unknown): void {
  parent.postMessage({ event: true, method, payload })
}

/** Real-disk io: reads fetch a range (never the whole file into memory), writes go to a streaming sink */
const io: BackendIo = {
  fileSize: async (path) => {
    try {
      const fh = await open(path, 'r')
      try {
        const st = await fh.stat()
        // A directory is not a file: dropping onto a folder must read the same sentence as "could not be read" (criterion OS-045)
        return st.isFile() ? st.size : null
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }
  },

  readRange: async (path, start, length) => {
    const fh = await open(path, 'r')
    try {
      const buf = Buffer.alloc(length)
      const { bytesRead } = await fh.read(buf, 0, length, start)
      return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead)
    } finally {
      await fh.close()
    }
  },

  sink: (path): Sink => {
    let fh: Promise<import('node:fs/promises').FileHandle> | null = null
    let bytes = 0
    const ensure = async (): Promise<import('node:fs/promises').FileHandle> => {
      if (!fh) {
        await mkdir(dirname(path), { recursive: true })
        fh = open(path, 'w')
      }
      return fh
    }
    return {
      append: async (chunk) => {
        const h = await ensure()
        await h.write(chunk, 0, chunk.byteLength, bytes)
        bytes += chunk.byteLength
      },
      finish: async () => {
        if (fh) await (await fh).close()
        else {
          // A zero-byte object still deserves an empty file on disk: saying "there is no file" after a successful download would be lying
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, Buffer.alloc(0))
        }
        return bytes
      },
      abort: async () => {
        if (fh) await (await fh).close().catch(() => undefined)
        await rm(path, { force: true }).catch(() => undefined)
      }
    }
  }
}

parent.on('message', (event) => {
  const { seq, method, payload } = event.data ?? {}
  void handle(String(method), payload, io, emit)
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // The error sent back to the front end is the plain sentence the user should read — never a stack trace
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

parent.postMessage({ ready: true })
