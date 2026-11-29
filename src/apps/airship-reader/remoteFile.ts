import type { AppApi } from '@airship/contract'
import { readRange } from './library'

/**
 * 把后端的范围读包装成 foliate-js 需要的 File-like。
 *
 * 关键点：slice(from, to) 不是一次性读整本，而是返回一个"用到才去取字节"的
 * 懒 Blob。foliate 渲染某一节时只会 slice 那一节用到的范围，
 * 大书（几百 MB 的扫描版除外）内存占用和首开速度都靠这个。
 *
 * 取字节的通道是随包自带的后端进程（api.backend.invoke('range')）——桥面上的 fs 那一面
 * 整族退场了，渲染进程只管渲染，磁盘的随机读归 Node 侧。线上是 base64，
 * 一截 64KB 量级，解一次的成本摊在渲染那一节的解析里不算代价。
 */

const CHUNK = 0x8000

/** 书库里的书（按 id，读的是那份副本）或用户刚选来的文件（按绝对路径，导入前 foliate 要先读它） */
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
