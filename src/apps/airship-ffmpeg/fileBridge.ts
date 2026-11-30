/**
 * The UI side's file mouth: all five verbs turn into `invoke` calls to the bundled backend; bytes travel as base64.
 *
 * The renderer knows no fs — the rules live in `backendStore.ts`, the on-disk implementation in `backend.ts`;
 * this file only hands paths over and turns replies into shapes the UI can use.
 */

import type { AppApi } from '@airship/contract'
import type { FileStat } from './backendStore'

export type { FileStat }

/** Subtitle previews read only the head of the file: recognizing a track needs those two lines of dialogue; the whole ass (with style sheet) need not enter memory */
export const HEAD_BYTES = 256 * 1024

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/** Unreadable (gone from disk) means null; the UI decides which sentence to show */
export function statFile(api: AppApi, path: string): Promise<FileStat | null> {
  return api.backend.invoke<FileStat | null>('stat', { path })
}

export async function readHead(api: AppApi, path: string, bytes = HEAD_BYTES): Promise<Uint8Array | null> {
  const b64 = await api.backend.invoke<string | null>('head', { path, bytes })
  return b64 === null ? null : fromB64(b64)
}

export function copyFile(api: AppApi, source: string, target: string): Promise<null> {
  return api.backend.invoke<null>('copy', { source, target })
}

export function removeFile(api: AppApi, path: string): Promise<null> {
  return api.backend.invoke<null>('remove', { path })
}

/** Entry names inside a directory; null if not a directory or unreadable */
export function listDir(api: AppApi, path: string): Promise<string[] | null> {
  return api.backend.invoke<string[] | null>('list', { path })
}
