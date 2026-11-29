import type { AppApi } from '@airship/contract'

/**
 * 渲染侧够不着盘：挑来的 SVG 与写出去的图标都翻成对随包后端的调用。
 *
 * 这里只做递参数与解 base64 两件事，判据（读不到给 null）住在 `backendStore.ts`。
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

/** 挑来的那份 SVG：读不到（不存在、是个目录）回 null */
export async function readSvg(api: AppApi, path: string): Promise<string | null> {
  const b64 = await api.backend.invoke<string | null>('read', { path })
  return b64 === null ? null : new TextDecoder('utf-8').decode(fromB64(b64))
}

export function writeIcon(api: AppApi, path: string, bytes: Uint8Array): Promise<void> {
  return api.backend.invoke<void>('write', { path, b64: toB64(bytes) })
}
