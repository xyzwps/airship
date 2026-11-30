import type { AppApi } from '@airship/contract'

/**
 * The render side cannot reach the disk: reading files, writing exports and font copies all
 * become calls to the backend that ships with the package.
 *
 * This does two things only — pass the arguments along, and decode the base64 that comes back into bytes.
 * The judgement (null when unreadable, that plain sentence back when a write fails) lives in
 * `backendStore.ts`, and the tests run that same copy.
 */

const CHUNK = 0x8000

function toB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += CHUNK) {
    const slice = bin.slice(i, i + CHUNK)
    for (let j = 0; j < slice.length; j += 1) out[i + j] = slice.charCodeAt(j)
  }
  return out
}

/** A picked file: null when it cannot be read (missing, or a directory) */
export async function readBytes(api: AppApi, path: string): Promise<Uint8Array | null> {
  const b64 = await api.backend.invoke<string | null>('read', { path })
  return b64 === null ? null : fromB64(b64)
}

export function writeText(api: AppApi, path: string, text: string): Promise<void> {
  return api.backend.invoke<void>('write', { path, text })
}

export function writeBytes(api: AppApi, path: string, bytes: Uint8Array): Promise<void> {
  return api.backend.invoke<void>('write', { path, b64: toB64(bytes) })
}

/** The font copy lands under fonts/ in the data directory; re-reading it across sessions depends on that */

export function saveFont(api: AppApi, file: string, bytes: Uint8Array): Promise<void> {
  return api.backend.invoke<void>('saveFont', { file, b64: toB64(bytes) })
}

export async function readFont(api: AppApi, file: string): Promise<Uint8Array | null> {
  const b64 = await api.backend.invoke<string | null>('readFont', { file })
  return b64 === null ? null : fromB64(b64)
}
