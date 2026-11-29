/**
 * 画布编辑器的后端业务：读文件、写文件、字体副本存进数据目录——纯函数，盘上的事都交给一张 io。
 *
 * `backend.ts` 用 node:fs 喂它；用例把同一份 `handle` 接在 TestAirship 的内存卷上跑，
 * 测的就是真后端的逻辑本身，不是另抄的一份。
 *
 * 对外的方法（渲染侧 fileBridge.ts 是唯一说话人）：
 *   read   {path}          → base64 | null   挑来的 SVG / 桌布图片 / 字体文件都走这一档
 *   write  {path, text|b64}→ null            导出落盘：文本一份、位图一份
 *   saveFont {file, b64}   → null            字体副本进 data/fonts/<file>，跨会话重读靠它
 *   readFont {file}        → base64 | null
 *
 * 字节一律 base64 过消息面（后端与渲染侧之间的线格式，见 reader 那边同样的取舍）：
 * 导出的位图与字体是几十 KB 到几 MB 量级，多出的三分之一在本地进程间不算代价。
 *
 * 读不到不是错：`read` / `readFont` 回 null，由界面念自己那句
 * （「SVG 文件读取失败」/「图片读取失败」/「无法解析字体 x」）。
 * 写不下去才是错——消息回给界面，接在「导出失败：{message}」那句里念。
 */

/** 后端要碰盘的那几件事——真后端一份 node:fs 的，用例一份内存的 */
export interface BackendIo {
  /** 数据目录里那个名字的绝对路径 */
  dataPath(name: string): string
  /** 读不到（没有这个文件）就 null */
  readBytes(path: string): Promise<Uint8Array | null>
  /** 写之前把父目录带出来 */
  writeBytes(path: string, data: Uint8Array): Promise<void>
}

/** 字体副本的落点：数据目录下的 fonts/ */
const FONT_DIR = 'fonts'

/** 字体文件名由字体自己的 PostScript 名洗出来，这里只拦得住越出 fonts/ 的写法 */
function fontName(file: unknown): string {
  const name = String(file ?? '')
  if (name === '' || /[\\/]/.test(name) || name === '..') throw new Error('字体文件名不正确')
  return name
}

const handlers: Record<string, (payload: any, io: BackendIo) => unknown | Promise<unknown>> = {
  read: async ({ path }, io) => {
    const bytes = await io.readBytes(String(path))
    return bytes === null ? null : toB64(bytes)
  },

  write: async ({ path, text, b64 }, io) => {
    const data = typeof text === 'string' ? new TextEncoder().encode(text) : fromB64(String(b64 ?? ''))
    await io.writeBytes(String(path), data)
    return null
  },

  saveFont: async ({ file, b64 }, io) => {
    await io.writeBytes(io.dataPath(`${FONT_DIR}/${fontName(file)}`), fromB64(String(b64 ?? '')))
    return null
  },

  readFont: async ({ file }, io) => {
    const bytes = await io.readBytes(io.dataPath(`${FONT_DIR}/${fontName(file)}`))
    return bytes === null ? null : toB64(bytes)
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
