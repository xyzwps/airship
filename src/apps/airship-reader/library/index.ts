import type { AppApi } from '@airship/contract'

/**
 * Reader 的书库门脸：渲染侧说的那几句话，翻成对后台进程的调用。
 *
 * 真活住在 `backendStore.ts`（Node 侧，随包自带的后端进程跑）——
 * 书目、导入判重、封面、进度都在那里判、在那里落盘。
 * 桥面上没有文件动词：渲染进程只管渲染，字节的路归后端。
 * 这里只剩两件事——把参数递过去、把回来的字节地址解成能用的形状。
 *
 * 契约带版本：公开 API 变更要升 `LIBRARY_API_VERSION`；
 * 持久结构自己也有 version（library.json 里那个，在 `backendStore.ts`）。
 *
 * 数据落在应用数据目录的 library/ 下（`~/.airship/data/airship-reader/library/`）：
 *   library.json        书目索引
 *   files/<id><ext>     书的本体（导入时拷进来，不依赖用户原路径还活着）
 *   covers/<id>.<ext>   封面图
 */

export { LIBRARY_API_VERSION } from './backendStore'

export type { BookFormat, BookMeta, BookProgress, BookRecord } from './backendStore'
import type { BookFormat, BookMeta, BookProgress, BookRecord } from './backendStore'

/** 发给后端的载荷是 base64，渲染侧这一层继续收 Uint8Array：调用方不该关心线上传输的形状 */
export interface AddBookInput {
  sourcePath: string
  format: BookFormat
  title: string
  author: string
  meta?: BookMeta
  /** 封面字节；不提供则无封面 */
  coverBytes?: Uint8Array
  coverExt?: string
}

/**
 * 浏览器侧的 base64：没有 Buffer，分片走 btoa，免得超长字符串把栈吃掉。
 */
function toB64(bytes: Uint8Array): string {
  let out = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(out)
}

export function loadBooks(api: AppApi): Promise<BookRecord[]> {
  return api.backend.invoke<BookRecord[]>('load')
}

export function saveBooks(api: AppApi, books: BookRecord[]): Promise<void> {
  return api.backend.invoke<void>('save', { books })
}

export async function addBook(api: AppApi, input: AddBookInput): Promise<BookRecord> {
  return api.backend.invoke<BookRecord>('add', {
    sourcePath: input.sourcePath,
    format: input.format,
    title: input.title,
    author: input.author,
    meta: input.meta,
    coverB64: input.coverBytes && input.coverBytes.length > 0 ? toB64(input.coverBytes) : undefined,
    coverExt: input.coverExt
  })
}

export async function removeBook(api: AppApi, id: string): Promise<void> {
  coverCache.delete(id)
  await api.backend.invoke<void>('remove', { id })
}

export async function setProgress(api: AppApi, id: string, progress: BookProgress | null): Promise<void> {
  await api.backend.invoke<void>('progress', { id, progress })
}

/** 导入前问一句大小：读不到就是 null，界面据此报错 */
export function fileSize(api: AppApi, path: string): Promise<number | null> {
  return api.backend.invoke<number | null>('sizeOf', { path })
}

/** 一段字节（base64）——foliate 每次只取它那一节用到的范围，整本不进内存 */
export function readRange(
  api: AppApi,
  where: { path?: string; rel?: string; id?: string },
  start: number,
  length: number
): Promise<string> {
  return api.backend.invoke<string>('range', { ...where, start, length })
}

/**
 * 封面转成能直接给 `<img>` 用的地址。
 *
 * 后端把图读成 data: URL 递回来：应用窗口的 CSP 放行 `'self' blob: data:`，而页面本身是
 * `file://` 加载的——Chromium 不把 `file:` 子资源算作 `'self'`，拼出来的地址会被拦下来，
 * 书架上就是一座破图。data URL 随消息一起到，省掉渲染侧再解一次字节。
 *
 * 同一本书按 id 缓存：书架每次刷新都重新取一遍地址，不该每次都让后端读盘。
 */
const coverCache = new Map<string, string>()

export async function coverUrl(api: AppApi, book: BookRecord): Promise<string | null> {
  if (!book.cover) return null
  const cached = coverCache.get(book.id)
  if (cached) return cached

  const url = await api.backend.invoke<string | null>('cover', { id: book.id })
  if (url) coverCache.set(book.id, url)
  return url
}
