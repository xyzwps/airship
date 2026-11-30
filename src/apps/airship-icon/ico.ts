/**
 * The ICO container: this one place is the only one that knows the byte layout.
 *
 * The shape follows the standard in `docs/apps/icons.md`, and the field values come from measuring
 * the 12 real icos in this repo (books / wsld / templates read frame by frame:
 * `reserved=0 type=1 colors=0 reserved=0 planes=0 bits=32`, frames in ascending size order, first
 * frame at offset 118 = 6 + 7×16) — not written from memory.
 *
 * Frames are always PNG (the post-Vista ICO form): what the renderer's
 * `canvas.toBlob('image/png')` produces is already RGBA 32-bit, which matches the standard's
 * "32-bit color per frame, PNG-compressed inside" — no transcoding step needed.
 */

/** The standard's 7 frames; the author-facing floor (16/32/48/256) is a subset */
export const ICON_FRAME_SIZES = [16, 24, 32, 48, 64, 128, 256]

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const HEADER_BYTES = 6
const ENTRY_BYTES = 16
/** 256 is written as 0 in the ICO directory, so one frame maxes out at 256 */
export const MAX_FRAME_SIZE = 256

export interface IcoFrame {
  /** Square side length, 1 – 256 */
  size: number
  png: Uint8Array
}

export interface IcoEntry {
  size: number
  offset: number
  bytes: number
  /** Whether the frame is PNG (otherwise it's old-style BMP, which this standard doesn't accept) */
  png: boolean
  /** Bit depth declared in the directory */
  bitCount: number
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)
}

/** PNG's IHDR: width, height, bit depth, color type; null when it isn't a PNG */
export function readPngIhdr(bytes: Uint8Array): { width: number; height: number; bitDepth: number; colorType: number } | null {
  // signature 8 + length 4 + 'IHDR' 4 + width 4 + height 4 + depth 1 + color type 1 = 30; one byte short and there's no IHDR
  if (!isPng(bytes) || bytes.length < 30) return null
  const at = 8 + 4 + 4
  return {
    width: (bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!,
    height: (bytes[at + 4]! << 24) | (bytes[at + 5]! << 16) | (bytes[at + 6]! << 8) | bytes[at + 7]!,
    bitDepth: bytes[at + 8]!,
    colorType: bytes[at + 9]!
  }
}

/** Assemble the bytes of one .ico: frames enter the directory sorted by side length, same order as the 12 in-repo files */
export function buildIco(frames: readonly IcoFrame[]): Uint8Array {
  if (frames.length === 0) throw new Error('An ico needs at least one frame.')
  const sorted = [...frames].sort((a, b) => a.size - b.size)
  for (const frame of sorted) {
    if (!Number.isInteger(frame.size) || frame.size < 1 || frame.size > MAX_FRAME_SIZE) {
      throw new Error(`Frame size must be between 1 and ${MAX_FRAME_SIZE} px, got ${frame.size}`)
    }
  }
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.size === sorted[i - 1]!.size) {
      throw new Error(`Only one frame per size: ${sorted[i]!.size} appears twice`)
    }
  }

  const total = HEADER_BYTES + sorted.length * ENTRY_BYTES + sorted.reduce((sum, f) => sum + f.png.length, 0)
  const out = new Uint8Array(total)
  const put16 = (at: number, v: number) => {
    out[at] = v & 0xff
    out[at + 1] = (v >> 8) & 0xff
  }
  const put32 = (at: number, v: number) => {
    out[at] = v & 0xff
    out[at + 1] = (v >> 8) & 0xff
    out[at + 2] = (v >> 16) & 0xff
    out[at + 3] = (v >>> 24) & 0xff
  }

  put16(2, 1) // type 1 = icon (0 is cursor)
  put16(4, sorted.length)

  let dataAt = HEADER_BYTES + sorted.length * ENTRY_BYTES
  sorted.forEach((frame, i) => {
    const ihdr = readPngIhdr(frame.png)
    if (!ihdr) throw new Error(`Frame ${i + 1} (${frame.size} px) is not a PNG`)
    if (ihdr.width !== frame.size || ihdr.height !== frame.size) {
      throw new Error(`Frame ${i + 1} claims ${frame.size} px but the image itself is ${ihdr.width} × ${ihdr.height}`)
    }
    const entry = HEADER_BYTES + i * ENTRY_BYTES
    // 256 reads as 0 in the directory (one byte can't hold it)
    out[entry] = frame.size % 256
    out[entry + 1] = frame.size % 256
    out[entry + 2] = 0 // palette color count: 0 for 32-bit truecolor
    out[entry + 3] = 0
    put16(entry + 4, 0) // planes: all 12 measured files had 0
    put16(entry + 6, 32)
    put32(entry + 8, frame.png.length)
    put32(entry + 12, dataAt)
    out.set(frame.png, dataAt)
    dataAt += frame.png.length
  })
  return out
}

/** Read the directory back (self-check at write time: the UI's "7 frames, 32-bit PNG each" depends on it) */
export function describeIco(bytes: Uint8Array): IcoEntry[] {
  if (bytes.length < HEADER_BYTES) throw new Error("This isn't an ico: the header can't even be read.")
  if (bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 1 || bytes[3] !== 0) {
    throw new Error("This isn't an ico: the reserved bytes or type don't match (an icon should be 0,0,1,0).")
  }
  const count = bytes[4]! | (bytes[5]! << 8)
  const get32 = (at: number): number =>
    bytes[at]! + (bytes[at + 1]! << 8) + (bytes[at + 2]! << 16) + bytes[at + 3]! * 0x1000000
  const entries: IcoEntry[] = []
  for (let i = 0; i < count; i++) {
    const entry = HEADER_BYTES + i * ENTRY_BYTES
    entries.push({
      size: (bytes[entry] ?? 0) || 256,
      offset: get32(entry + 12),
      bytes: get32(entry + 8),
      png: isPng(bytes.subarray(get32(entry + 12), get32(entry + 12) + 8)),
      bitCount: bytes[entry + 6]! | (bytes[entry + 7]! << 8)
    })
  }
  return entries
}

/** The wording of the directory-summary line: 7 frames → "16/24/32/48/64/128/256" */
export function frameSizesPhrase(entries: readonly IcoEntry[]): string {
  return entries.map((e) => e.size).join('/')
}
