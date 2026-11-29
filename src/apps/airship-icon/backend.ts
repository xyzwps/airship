/**
 * 图标助手的后端：随包自带、由 runtime 起成它自己的一份进程。
 *
 * 有它靠的是约定，不是清单：产包流水把这份文件（连同它 import 的 `backendStore.ts`）
 * 编成包根那份 `backend.js`，runtime 在包里看到那个条目才起进程。
 * 盘上的事只有两件——把挑来的 SVG 读成字节、把算好的图标写进另存为给的落点，
 * 桥面上因此不再要 fs 那一面。
 *
 * 线与规矩（契约见 airship 文档的 backend 一节）：
 *   - 启动后**第一件事**发 `{ ready: true }`，runtime 才把调用喂进来；
 *   - runtime 发来 `{ seq, method, payload }`，回 `{ seq, ok: true, value }` 或 `{ seq, ok: false, error }`。
 *
 * 它崩了不拖累窗口：在途的调用听到「后端程序中途退出」，下一次调用拉起新的进程。
 */

import { mkdir, open, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { handle, type BackendIo } from './backendStore'

/** runtime（utilityProcess）给的消息端口——Electron 那份类型不在这里，声明够用的形状 */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string; payload?: unknown } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort

/** 真盘上的 io：写之前把父目录带出来，读不到给 null 而不是抛 */
const io: BackendIo = {
  readBytes: async (path) => {
    try {
      const fh = await open(path, 'r')
      try {
        const st = await fh.stat()
        // 目录不算文件：选中文件夹与读不到念同一句
        if (!st.isFile()) return null
        return view(await fh.readFile())
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }
  },

  writeBytes: async (path, data) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }
}

function view(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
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
