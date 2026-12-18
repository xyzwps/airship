/**
 * The ICNS container (macOS app icon): PNG representations in one file.
 *
 * A modern .icns is an 'icns' header followed by typed chunks. macOS maps each type code
 * to a point size and scale (icp4 = 16, ic07 = 128, ic10 = 512@2x, ic11 = 16@2x, …), so the
 * same pixel size can appear under two codes. The chunk table below is the standard set an
 * Electron/macOS icon pipeline expects: 16 through 1024 px, all PNG-compressed.
 */
import { readPngIhdr } from './ico.ts'

export interface PngFrame {
  /** Square side length in pixels */
  size: number
  png: Uint8Array
}

/** Every representation Electron's macOS icon toolchain expects, in the conventional chunk order */
export const ICNS_ENTRIES = [
  { type: 'icp4', size: 16 },
  { type: 'icp5', size: 32 },
  { type: 'icp6', size: 64 },
  { type: 'ic07', size: 128 },
  { type: 'ic08', size: 256 },
  { type: 'ic09', size: 512 },
  { type: 'ic10', size: 1024 },
  { type: 'ic11', size: 32 },
  { type: 'ic12', size: 64 },
  { type: 'ic13', size: 256 },
  { type: 'ic14', size: 512 }
] as const

/** The distinct square sizes that have to be rendered once and reused across ICNS entries */
export const ICNS_FRAME_SIZES = [16, 32, 64, 128, 256, 512, 1024] as const

/** Assemble one .icns from square PNG frames covering every ICNS_FRAME_SIZES entry */
export function buildIcns(frames: readonly PngFrame[]): Uint8Array {
  const bySize = new Map<number, Uint8Array>()
  for (const frame of frames) bySize.set(frame.size, frame.png)
  for (const size of ICNS_FRAME_SIZES) {
    if (!bySize.has(size)) throw new Error(`An icns needs the ${size} px frame.`)
  }
  for (const { type, size } of ICNS_ENTRIES) {
    const png = bySize.get(size)!
    const ihdr = readPngIhdr(png)
    if (!ihdr) throw new Error(`ICNS ${type} (${size} px) is not a PNG`)
    if (ihdr.width !== size || ihdr.height !== size) {
      throw new Error(`ICNS ${type} claims ${size} px but the image itself is ${ihdr.width} × ${ihdr.height}`)
    }
  }

  const total = 8 + ICNS_ENTRIES.reduce((sum, entry) => sum + 8 + bySize.get(entry.size)!.length, 0)
  const out = new Uint8Array(total)
  out.set([0x69, 0x63, 0x6e, 0x73], 0) // 'icns'
  const put32 = (at: number, v: number) => {
    out[at] = (v >>> 24) & 0xff
    out[at + 1] = (v >>> 16) & 0xff
    out[at + 2] = (v >>> 8) & 0xff
    out[at + 3] = v & 0xff
  }
  put32(4, total)

  let at = 8
  for (const { type, size } of ICNS_ENTRIES) {
    const png = bySize.get(size)!
    for (let i = 0; i < 4; i++) out[at + i] = type.charCodeAt(i)
    put32(at + 4, 8 + png.length)
    out.set(png, at + 8)
    at += 8 + png.length
  }
  return out
}
