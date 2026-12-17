/**
 * The canvas editor's backend business: read files, write files, keep font copies in the data
 * directory — pure functions, with everything disk-shaped delegated to a single io object.
 *
 * `backend.ts` feeds it node:fs; the tests attach the very same `handle` to TestAirship's in-memory
 * volume, so what gets exercised is the real backend's logic, not a second copy of it.
 *
 * The exposed methods (the render side's fileBridge.ts is the only speaker):
 *   read   {path}          → base64 | null   picked SVGs / underlay images / font files all use this one
 *   write  {path, text|b64}→ null            export to disk: one for text, one for bitmaps
 *   saveFont {file, b64}   → null            the font copy goes to data/fonts/<file>, re-reading across sessions relies on it
 *   readFont {file}        → base64 | null
 *
 * Bytes always cross the wire as base64 (the line format between the backend and the render side,
 * same trade-off as the reader made):
 * exported bitmaps and fonts are tens of KB to a few MB, and the extra third costs nothing between local processes.
 *
 * A failed read is not an error: `read` / `readFont` return null and the interface reads its own
 * sentence
 * (「SVG 文件读取失败」/「图片读取失败」/「无法解析字体 x」).
 * A failed write is an error — the message goes back to the interface and is read out inside the
 * 「导出失败：{message}」 sentence.
 */

/** The few things the backend needs the disk for — the real backend brings node:fs, the tests bring an in-memory one */
export interface BackendIo {
  /** the absolute path of that name inside the data directory */
  dataPath(name: string): string
  /** null when it cannot be read (no such file) */
  readBytes(path: string): Promise<Uint8Array | null>
  /** create the parent directory before writing */
  writeBytes(path: string, data: Uint8Array): Promise<void>
}

/** Where font copies land: fonts/ under the data directory */
const FONT_DIR = 'fonts'

/** The font file name is washed out of the font's own PostScript name; all this can catch is spelling that escapes fonts/ */
function fontName(file: unknown): string {
  const name = String(file ?? '')
  if (name === '' || /[\\/]/.test(name) || name === '..') throw new Error('Invalid font file name')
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

/** One call. If the disk blows up, the exception message goes back to the interface verbatim — it has to be readable aloud, not a stack trace */
export async function handle(method: string, payload: unknown, io: BackendIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`Method the backend does not know: ${method}`)
  return handler(payload ?? {}, io)
}

/* ---------------- base64: the single encoding for bytes crossing the wire ---------------- */


function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function fromB64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
