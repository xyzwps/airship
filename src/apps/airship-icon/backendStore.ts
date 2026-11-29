/**
 * 图标助手的后端业务：把渲染侧算好的字节落到用户选的落点，把挑来的 SVG 读回去。
 *
 * `backend.ts` 用 node:fs 喂这份 handle；用例把同一个 `handle` 接在 TestAirship 的内存卷上跑。
 * 图标本身（rasterize / buildIco）仍在渲染侧算——那是 canvas 与字节的活，不碰盘。
 *
 * 对外的方法（渲染侧 fileBridge.ts 是唯一说话人）：
 *   read  {path}            → base64 | null   挑来的 SVG；读不到就是 null，由界面念那句
 *   write {path, b64}       → null            另存为给的落点：png 与 ico 都走这一档
 *
 * 字节一律 base64 过消息面——后端与渲染侧之间的线格式，量级是几十 KB。
 */

/** 后端要碰盘的那几件事——真后端一份 node:fs 的，用例一份内存的 */
export interface BackendIo {
  /** 读不到（没有这个文件、是个目录）就 null */
  readBytes(path: string): Promise<Uint8Array | null>
  /** 写之前把父目录带出来 */
  writeBytes(path: string, data: Uint8Array): Promise<void>
}

const handlers: Record<string, (payload: any, io: BackendIo) => unknown | Promise<unknown>> = {
  read: async ({ path }, io) => {
    const bytes = await io.readBytes(String(path))
    return bytes === null ? null : toB64(bytes)
  },

  write: async ({ path, b64 }, io) => {
    await io.writeBytes(String(path), fromB64(String(b64 ?? '')))
    return null
  }
}

/** 一次调用。盘上的事炸了让异常消息原样回界面——那句要念得出口，别回堆栈 */
export async function handle(method: string, payload: unknown, io: BackendIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`后端不认的方法：${method}`)
  return handler(payload ?? {}, io)
}

/* ---------------- base64：字节过消息面的唯一编码 ---------------- */

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function fromB64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
