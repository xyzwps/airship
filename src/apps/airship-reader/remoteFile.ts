import type { AppApi } from '@airship/contract'
import { readRange } from './library'

/**
 * Wraps the backend's range reads into the File-like foliate-js needs.
 *
 * The key point: slice(from, to) does not read the whole book at once; it returns a lazy Blob
 * that "fetches bytes only when used". When foliate renders one section it only slices the ranges
 * that section needs — for large books (excluding hundred-MB scans) both memory use and first
 * open time ride on this.
 * The byte channel is the backend process shipped with the package (api.backend.invoke('range')) —
 * the whole fs surface on the bridge has retired; the renderer only renders, random disk reads go
 * to the Node side. The wire carries base64, slices are 64KB-scale, and one decode is negligible
 * next to parsing the section it feeds.
 */

const CHUNK = 0x8000

/** A book in the library (by id, reading the stored copy) or a file the user just picked (absolute path — foliate must read it before import) */
export type ByteSource = { id: string } | { path: string }

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += CHUNK) {
    const slice = bin.slice(i, i + CHUNK)
    for (let j = 0; j < slice.length; j += 1) out[i + j] = slice.charCodeAt(j)
  }
  return out
}

export interface RemoteFile {
  name: string
  type: string
  size: number
  slice(from?: number, to?: number): unknown
  arrayBuffer(): Promise<ArrayBuffer>
}

function lazyBlob(api: AppApi, source: ByteSource, start: number, length: number) {
  let cache: Promise<Blob> | null = null

  const load = async (): Promise<Blob> => {
    const chunks: Uint8Array[] = []
    let done = 0
    while (done < length) {
      const want = Math.min(CHUNK, length - done)
      const b64 = await readRange(api, source, start + done, want)
      const bytes = fromB64(b64)
      chunks.push(bytes)
      done += bytes.length
      if (bytes.length === 0) break
    }
    return new Blob(chunks as BlobPart[], { type: 'application/octet-stream' })
  }

  const blob = (): Promise<Blob> => (cache ??= load())

  return {
    size: length,
    type: '',
    arrayBuffer: async () => (await blob()).arrayBuffer(),
    text: async () => (await blob()).text(),
    blob,
    stream: async () => (await blob()).stream()
  }
}

export function remoteFile(api: AppApi, source: ByteSource, size: number, name: string): RemoteFile {
  return {
    name,
    type: 'application/octet-stream',
    size,
    slice: (from = 0, to = size) => lazyBlob(api, source, from, Math.max(0, Math.min(to, size) - from)),
    arrayBuffer: async () => (await lazyBlob(api, source, 0, size).blob()).arrayBuffer()
  }
}
