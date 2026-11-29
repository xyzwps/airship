/**
 * 墨读的后端：随包自带、由 runtime 起成它自己的一份进程。
 *
 * 有它靠的是约定，不是清单：产包流水把这份文件（连同它 import 的 `library/backendStore.ts`）
 * 编成包根那份 `backend.js`，runtime 在包里看到那个条目才起进程。
 * 书库的事全在这里——索引、判重、封面、进度、书本体的字节，
 * 渲染侧只剩书架与阅读器两块界面，桥面上因此不再要 fs 那一面。
 *
 * 线与规矩（契约见 airship 文档的 backend 一节）：
 *   - 启动后**第一件事**发 `{ ready: true }`，runtime 才把调用喂进来；
 *   - runtime 发来 `{ seq, method, payload }`，回 `{ seq, ok: true, value }` 或 `{ seq, ok: false, error }`；
 *   - 数据目录从 `AIRSHIP_DATA_DIR` 拿——与渲染侧说的是同一个目录，老数据原地不动；
 *   - 字节过消息面用 base64（`range` 一截、`cover` 一张图），渲染侧解一次就交给 foliate。
 *
 * 它崩了不拖累窗口：在途的调用听到「后端程序中途退出」，下一次调用拉起新的进程。
 */

import { copyFile, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { handle, type LibraryIo } from './library/backendStore'

/** runtime（utilityProcess）给的消息端口——Electron 那份类型不在这里，声明够用的形状 */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort
const DATA_DIR = process.env.AIRSHIP_DATA_DIR ?? '.'
/** 书库根目录：数据目录下的 library/ */
const LIBRARY_ROOT = join(DATA_DIR, 'library')

const view = (buf: Buffer): Uint8Array => new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)

/** 真盘上的 io：写之前把父目录带出来，读不到给 null 而不是抛 */
const io: LibraryIo = {
  libraryPath: (...segments) => join(LIBRARY_ROOT, ...segments),

  readBytes: async (path) => {
    try {
      return view(await readFile(path))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  },

  /** 只取要的那一截：几百 MB 的书为读一节整本进内存是不划算的 */
  readRange: async (path, start, length) => {
    let fh: import('node:fs/promises').FileHandle | null = null
    try {
      fh = await open(path, 'r')
      const buf = Buffer.alloc(length)
      const { bytesRead } = await fh.read(buf, 0, length, start)
      return view(buf.subarray(0, bytesRead))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    } finally {
      await fh?.close().catch(() => undefined)
    }
  },

  writeBytes: async (path, data) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  },

  copyIn: async (source, target) => {
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
  },

  removeFile: (path) => rm(path, { force: true }),

  fileSize: async (path) => {
    try {
      const fh = await open(path, 'r')
      try {
        const st = await fh.stat()
        // 目录不算文件，读不到的源文件与选中的文件夹念同一句
        return st.isFile() ? st.size : null
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }
  }
}

parent.on('message', (event) => {
  const { seq, method, payload } = event.data ?? {}
  void handle(String(method), payload, io)
    .then((value) => parent.postMessage({ seq, ok: true, value }))
    .catch((e: unknown) => {
      // 回给前端的 error 就是要念给用户听的人话——别回堆栈
      parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
    })
})

parent.postMessage({ ready: true })
