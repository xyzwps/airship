/**
 * 界面这侧的文件嘴：五句话都转成对随包后端的 `invoke`，字节走 base64。
 *
 * 渲染进程不认识 fs——判据住在 `backendStore.ts`，落盘的实现住在 `backend.ts`，
 * 这里只负责把路径递过去、把回话换成界面用得上的形状。
 */

import type { AppApi } from '@airship/contract'
import type { FileStat } from './backendStore'

export type { FileStat }

/** 字幕预览只读物体开头：认轨要的是那两句台词，整份 ass（带样式表）没必要进内存 */
export const HEAD_BYTES = 256 * 1024

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/** 读不到（不在盘上了）就是 null，由界面决定念哪句 */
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

/** 目录里的条目名；不是目录或读不到给 null */
export function listDir(api: AppApi, path: string): Promise<string[] | null> {
  return api.backend.invoke<string[] | null>('list', { path })
}
