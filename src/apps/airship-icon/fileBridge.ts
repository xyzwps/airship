import type { AppApi } from '@airship/contract'

/**
 * The renderer can't reach the disk: both the picked SVG and the written icons become calls to the
 * bundled backend.
 *
 * This file only passes parameters and decodes base64; the decision (unreadable → null) lives in
 * `backendStore.ts`.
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

/** The picked SVG: unreadable (missing, or a directory) returns null */
export async function readSvg(api: AppApi, path: string): Promise<string | null> {
  const b64 = await api.backend.invoke<string | null>('read', { path })
  return b64 === null ? null : new TextDecoder('utf-8').decode(fromB64(b64))
}

export function writeIcon(api: AppApi, path: string, bytes: Uint8Array): Promise<void> {
  return api.backend.invoke<void>('write', { path, b64: toB64(bytes) })
}
