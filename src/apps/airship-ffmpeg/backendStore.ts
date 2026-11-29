/**
 * FFmpeg 应用的后端业务：盘上那几件事的判据全在这里，进程与 fs 的实现从外面喂进来。
 *
 * `backend.ts` 用 node:fs 填一份 `BackendIo`（随包自带的后端进程）；用例把同一份 `handle`
 * 接在 TestAirship 的内存卷上跑——测的是真后端那份逻辑，不是另抄的一份。
 *
 * 为什么这几个动词归应用自己：渲染进程只管渲染，读文件大小、拿字幕开头那几百字节、
 * 把共享的字幕副本挪进 cache 目录、清临时文件——都是应用自己的事，桥面上没有 fs 这一面。
 *
 * 方法（界面侧只经 fileBridge.ts 说话）：
 *   stat    { path }              → { size, isDirectory } | null   读不到（没有这个文件）就是 null
 *   head    { path, bytes }       → base64 | null                  只取开头一截，整本字幕不必进内存
 *   copy    { source, target }    → null                           从对话框选来的路径拷进应用自己的目录
 *   remove  { path }              → null                           临时文件收摊
 *   list    { path }              → string[] | null                截图工装按目录找样片
 *
 * 路径是这个应用自己拼的，桥面上没有文件闸：后端是 Node 进程，node:fs 本来就在手边。
 */

export interface FileStat {
  size: number
  isDirectory: boolean
}

/** 后端要碰盘的那几件事——真后端一份 node:fs 的，用例一份内存的 */
export interface BackendIo {
  stat(path: string): Promise<FileStat | null>
  /** 只读一截：读不到的文件给 null，不替界面决定念什么 */
  readRange(path: string, start: number, length: number): Promise<Uint8Array | null>
  copy(source: string, target: string): Promise<void>
  remove(path: string): Promise<void>
  /** 目录里的条目名；不是目录或读不到给 null */
  list(path: string): Promise<string[] | null>
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

const handlers: Record<string, (payload: any, io: BackendIo) => unknown | Promise<unknown>> = {
  stat: ({ path }, io) => io.stat(String(path)),

  head: async ({ path, bytes }, io) => {
    const want = Math.max(0, Math.min(Number(bytes) || 0, 1024 * 1024))
    if (want === 0) return ''
    const got = await io.readRange(String(path), 0, want)
    return got === null ? null : toB64(got)
  },

  copy: async ({ source, target }, io) => {
    await io.copy(String(source), String(target))
    return null
  },

  remove: async ({ path }, io) => {
    await io.remove(String(path))
    return null
  },

  list: ({ path }, io) => io.list(String(path))
}

/** 这几个动词归文件那一路，进程那一路在 backend.ts 里自己认——一份名单，别在两处各写一遍 */
export function isFileMethod(method: string): boolean {
  return Object.prototype.hasOwnProperty.call(handlers, method)
}

/** 一次调用。回给人听的永远是人话——盘上的事炸了也让异常消息原样上界面 */
export async function handleFile(method: string, payload: unknown, io: BackendIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`后端不认的方法：${method}`)
  return handler(payload ?? {}, io)
}
