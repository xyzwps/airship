import type { AppApi } from '@airship/contract'

/**
 * 渲染侧够不着盘：读文件、写导出、字体副本都翻成对随包后端的调用。
 *
 * 这里只做两件事——把参数递过去、把回来的 base64 解成字节。
 * 判据（读不到给 null、写不下去回那句人话）住在 `backendStore.ts`，用例跑的也是那一份。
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

/** 挑来的文件：读不到（不存在、是个目录）回 null */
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

/** 字体副本进数据目录的 fonts/ 下，跨会话重读靠它 */
export function saveFont(api: AppApi, file: string, bytes: Uint8Array): Promise<void> {
  return api.backend.invoke<void>('saveFont', { file, b64: toB64(bytes) })
}

export async function readFont(api: AppApi, file: string): Promise<Uint8Array | null> {
  const b64 = await api.backend.invoke<string | null>('readFont', { file })
  return b64 === null ? null : fromB64(b64)
}
