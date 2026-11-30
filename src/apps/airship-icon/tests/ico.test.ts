import { describe, expect, it } from 'vitest'
import { buildIco, describeIco, frameSizesPhrase, ICON_FRAME_SIZES, isPng, readPngIhdr } from '../ico.ts'
import { PNG_SIGNATURE, squarePng } from './helpers/png.ts'

/**
 * Criteria for the ICO container layer (booklet: specs/airship-icon.md, "The icon.ico produced is
 * the standard's 7 frames"). Field values come from measuring the 12 real icos in-repo; see
 * docs/apps/icons.md and the header note in ico.ts.
 */
function frames(sizes: readonly number[]) {
  return sizes.map((size) => ({ size, png: squarePng(size) }))
}

describe('Assembling one ico', () => {
  it('IC-012 frames enter the directory sorted by side length, 256 reads as 0 there, each frame 32-bit PNG inside', () => {
    const bytes = buildIco(frames([256, 16, 128, 48, 64, 24, 32]))
    const entries = describeIco(bytes)

    expect(frameSizesPhrase(entries)).toBe('16/24/32/48/64/128/256')
    expect(entries.every((e) => e.bitCount === 32)).toBe(true)
    expect(entries.every((e) => e.png)).toBe(true)
    // Two bytes in the directory can't hold 256, so the standard writes 0; the reader converts it back
    expect(bytes[6]).toBe(16)
    expect(bytes[6 + 6 * 16]).toBe(0)
    // The first frame follows right after the 6 + 7×16 directory, same shape as templates/app/icon.ico in-repo
    expect(entries[0]!.offset).toBe(6 + 7 * 16)
    expect(entries.reduce((sum, e) => sum + e.bytes, 0) + entries[0]!.offset).toBe(bytes.length)
  })

  it('IC-014 With zero frames, no file comes out', () => {
    expect(() => buildIco([])).toThrow('An ico needs at least one frame.')
  })

  it('IC-015 Only one frame per size is allowed', () => {
    expect(() => buildIco(frames([32, 32]))).toThrow('Only one frame per size: 32 appears twice')
  })

  it('IC-016 A non-PNG frame names which frame number', () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0])
    expect(() => buildIco([{ size: 32, png: jpeg }])).toThrow('Frame 1 (32 px) is not a PNG')
  })

  it('IC-017 A directory size disagreeing with the image is refused', () => {
    expect(() => buildIco([{ size: 32, png: squarePng(16) }])).toThrow('Frame 1 claims 32 px but the image itself is 16 × 16')
  })

  it('IC-018 A frame size out of bounds reports the number received', () => {
    expect(() => buildIco([{ size: 300, png: squarePng(300) }])).toThrow('Frame size must be between 1 and 256 px, got 300')
  })

  it('IC-019 A file whose header does not match is not read as an ico', () => {
    expect(() => describeIco(Uint8Array.from([0, 0, 2, 0, 1, 0]))).toThrow(
      "This isn't an ico: the reserved bytes or type don't match (an icon should be 0,0,1,0)."
    )
    expect(() => describeIco(new Uint8Array(3))).toThrow("This isn't an ico: the header can't even be read.")
  })
})

describe('The PNG basics', () => {
  it('the fixture-built image has a real signature and a real IHDR', () => {
    const png = squarePng(48)
    expect(Array.from(png.slice(0, 8))).toEqual(PNG_SIGNATURE)
    expect(isPng(png)).toBe(true)
    expect(readPngIhdr(png)).toEqual({ width: 48, height: 48, bitDepth: 8, colorType: 6 })
    expect(ICON_FRAME_SIZES).toEqual([16, 24, 32, 48, 64, 128, 256])
  })
})
