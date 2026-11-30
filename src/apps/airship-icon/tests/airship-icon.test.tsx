// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TestAirship, mountUi } from '@airship/sdk/testing'
import AirshipIconApp from '../AirshipIconApp.tsx'
import { app } from '../app.ts'
import pkg from '../package.json'
import { describeIco, frameSizesPhrase, ICON_FRAME_SIZES } from '../ico.ts'
import { handle } from '../backendStore'
import { PNG_SIGNATURE } from './helpers/png.ts'
import { squarePng } from './helpers/png.ts'

/**
 * The UI layer (booklet: specs/airship-icon.md).
 *
 * jsdom has no 2D canvas, so the rasterization step is swapped for a stand-in: it decides which
 * sentence to speak using the real criterion `mayTaintCanvas`, and the frame content is a real PNG
 * built by `helpers/png.ts` (real signature, real IHDR), so the judgments in `ico.ts` run exactly as
 * on the real machine along this chain. "Were the pixels really painted" stays with the screenshot walkthrough.
 */
const TAINTED = "Can't draw this SVG: it contains foreignObject or external references, and the browser won't give up its pixels."
const BROKEN = "This SVG won't load: the root tag is unclosed, or the syntax is broken."

const raster = vi.hoisted(() => ({ calls: [] as Array<{ sizes: number[]; text: string }> }))

vi.mock('../rasterize.ts', async () => {
  const { mayTaintCanvas } = await import('../svgFit.ts')
  const TAINTED_MESSAGE = "Can't draw this SVG: it contains foreignObject or external references, and the browser won't give up its pixels."
  const BROKEN_SVG_MESSAGE = "This SVG won't load: the root tag is unclosed, or the syntax is broken."
  return {
    TAINTED_MESSAGE,
    BROKEN_SVG_MESSAGE,
    svgToFrames: async (svgText: string, sizes: number[]) => {
      raster.calls.push({ sizes: [...sizes], text: svgText })
      if (mayTaintCanvas(svgText)) throw new Error(TAINTED_MESSAGE)
      // The real path is img.onerror: an unclosed root tag won't load. The stand-in throws the same sentence on the same condition
      if (/<svg\b/i.test(svgText) && !/<\/svg>/i.test(svgText)) throw new Error(BROKEN_SVG_MESSAGE)
      return sizes.map((size) => ({ size, png: squarePng(size) }))
    },
    svgToPng: async (svgText: string, size: number) => squarePng(size)
  }
})

const GOOD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#1a6fc1"/></svg>'
const ATTR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="96px" height="64px"><rect width="96" height="64" fill="#1a6fc1"/></svg>'
const BARE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#1a6fc1"/></svg>'
const FOREIGN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><foreignObject width="24" height="24"><div xmlns="http://www.w3.org/1999/xhtml">字</div></foreignObject></svg>'
const UNCLOSED_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/>'

function makeFake(picks: Array<string[] | string | null> = [], files: Record<string, string> = {}) {
  return new TestAirship({
    id: app.id,
    picks,
    files,
    // Disk work lands on the fake's memory volume: it runs backendStore's real handle
    backend: (method, payload, _ctl, test) =>
      handle(method, payload, {
        readBytes: async (path) => {
          const hit = test.vol.get(path)
          if (hit === undefined) return null
          return typeof hit === 'string' ? new TextEncoder().encode(hit) : hit
        },
        writeBytes: async (path, data) => {
          test.vol.set(path, data)
        }
      })
  })
}

async function open(picks: Array<string[] | string | null> = [], files: Record<string, string> = {}) {
  const fake = makeFake(picks, files)
  const m = await mountUi(<AirshipIconApp api={fake.api} />, { fake })
  await m.settle()
  return { fake, m }
}

beforeEach(() => {
  raster.calls.length = 0
})

describe('Icon Helper input', () => {
  it('IC-001 The first screen reads out all three input routes', async () => {
    const { m } = await open()
    expect(m.text()).toContain('Icon Helper')
    expect(m.text()).toContain('Pick an SVG file')
    expect(m.text()).toContain('Drop a .svg in, press "Pick an SVG file", or paste the source into the box below.')
    m.unmount()
  })

  it('IC-002 Without a svg root tag it is refused at the door', async () => {
    const { m } = await open()
    await m.type('SVG source', 'hello world')
    await m.settle()
    expect(m.text()).toContain("That's not an SVG: there's no <svg> root tag.")
    expect(m.text()).toContain('Nothing to preview yet')
    m.unmount()
  })

  it('IC-003 After picking a file the source line reads its name, and the preview shows six sizes', async () => {
    const { m } = await open([['/in/demo.svg']], { '/in/demo.svg': GOOD_SVG })
    await m.press('Pick an SVG file')
    expect(m.text()).toContain('Source: demo.svg')
    for (const size of [15, 16, 32, 64, 128, 256]) expect(m.text()).toContain(`${size}px`)
    m.unmount()
  })

  it('IC-004 Cancelling the picker changes nothing', async () => {
    const { m } = await open([null])
    await m.press('Pick an SVG file')
    expect(m.text()).toContain('No file was picked; nothing changed.')
    expect(m.text()).toContain('Source: none yet')
    m.unmount()
  })

  it('IC-005 When the dropped file yields no bytes, point back to a legal route', async () => {
    const { m } = await open()
    await m.dropFiles('.svg-src', [new File([''], 'empty.svg', { type: 'image/svg+xml' })])
    expect(m.text()).toContain(
      'The dropped file gave no bytes (the File object in this window is only a label). Use "Pick an SVG file" instead, or paste the source into the box below.'
    )
    m.unmount()
  })

  it('IC-022 When the picked file can not be read, the original sentence is speakable', async () => {
    // The dialog handed back a path the disk doesn't have (moved away right after picking / a directory was picked)
    const { m } = await open(['/in/没了.svg'])
    await m.press('Pick an SVG file')
    await m.settle()
    expect(m.text()).toContain("That SVG couldn't be read (it's off disk now, or it's a directory).")
    expect(m.text()).toContain('Source: none yet')
    m.unmount()
  })

  it('IC-006 With a viewBox, read the viewBox', async () => {    const { m } = await open()
    await m.type('SVG source', GOOD_SVG)
    await m.settle()
    expect(m.text()).toContain('Original ratio 24 : 24 (from viewBox)')
    m.unmount()
  })

  it('IC-007 Root-tag width/height alone also counts, px suffixes too', async () => {
    const { m } = await open()
    await m.type('SVG source', ATTR_SVG)
    await m.settle()
    expect(m.text()).toContain("Original ratio 96 : 64 (from the root tag's width/height)")
    m.unmount()
  })

  it('IC-008 With neither present, fall back to a square and say so', async () => {
    const { m } = await open()
    await m.type('SVG source', BARE_SVG)
    await m.settle()
    expect(m.text()).toContain('This SVG has no viewBox and no numeric width/height; output as a 100 × 100 square.')
    m.unmount()
  })
})

describe('Icon Helper output', () => {
  it('IC-009 After choosing a target, what reads back from disk starts with the PNG signature', async () => {
    const { fake, m } = await open(['/out/icon.png'])
    await m.type('SVG source', GOOD_SVG)
    await m.settle()
    await m.type('PNG side', '512')
    await m.press('Make icon.png')

    const written = fake.vol.get('/out/icon.png') as Uint8Array
    expect(Array.from(written.slice(0, 8))).toEqual(PNG_SIGNATURE)
    expect(m.text()).toContain('icon.png written to /out/icon.png')
    expect(raster.calls.at(-1)?.sizes).toEqual([512])
    m.unmount()
  })

  it('IC-010 A side length out of range renders nothing', async () => {
    const { fake, m } = await open(['/out/icon.png'])
    await m.type('SVG source', GOOD_SVG)
    await m.settle()
    const before = fake.vol.size
    await m.type('PNG side', '4')
    await m.press('Make icon.png')

    expect(m.text()).toContain('PNG side length must be between 8 and 1024 px.')
    expect(fake.vol.size).toBe(before)
    expect(raster.calls).toEqual([])
    m.unmount()
  })

  it('IC-011 Cancelling the target means no file', async () => {
    const { fake, m } = await open([null])
    await m.type('SVG source', GOOD_SVG)
    await m.settle()
    await m.press('Make icon.ico')

    expect(m.text()).toContain('No save target picked; the file was not written.')
    expect(fake.vol.has('/out/icon.ico')).toBe(false)
    m.unmount()
  })

  it('IC-012 After writing, the directory reads back from disk: 7 frames ascending, each a 32-bit PNG', async () => {
    const { fake, m } = await open(['/out/icon.ico'])
    await m.type('SVG source', GOOD_SVG)
    await m.settle()
    await m.press('Make icon.ico')

    const ico = fake.vol.get('/out/icon.ico') as Uint8Array
    const entries = describeIco(ico)
    expect(frameSizesPhrase(entries)).toBe(ICON_FRAME_SIZES.join('/'))
    expect(entries.every((e) => e.bitCount === 32 && e.png)).toBe(true)
    // The 256 frame stores 0 in the directory; the reader converts it back
    expect(ico[6 + 6 * 16]).toBe(0)
    expect(ico[6 + 6 * 16 + 1]).toBe(0)
    expect(m.text()).toContain('16/24/32/48/64/128/256, 32-bit PNG per frame')
    expect(raster.calls.at(-1)?.sizes).toEqual([...ICON_FRAME_SIZES])
    m.unmount()
  })

  it('IC-013 The status line reads out the actual frame list and size', async () => {
    const { m } = await open(['/out/icon.ico'])
    await m.type('SVG source', GOOD_SVG)
    await m.settle()
    await m.press('Make icon.ico')
    expect(m.text()).toContain('icon.ico written to /out/icon.ico (16/24/32/48/64/128/256, 32-bit PNG per frame,')
    m.unmount()
  })

  it('IC-020 When the canvas will not hand over pixels, the original sentence is read', async () => {
    const { fake, m } = await open(['/out/icon.png'])
    await m.type('SVG source', FOREIGN_SVG)
    await m.settle()
    await m.press('Make icon.png')

    expect(m.text()).toContain(TAINTED)
    expect(fake.vol.has('/out/icon.png')).toBe(false)
    m.unmount()
  })

  it('IC-021 When the SVG will not load, the original sentence is read', async () => {
    const { m } = await open(['/out/icon.png'])
    await m.type('SVG source', UNCLOSED_SVG)
    await m.settle()
    await m.press('Make icon.png')
    expect(m.text()).toContain(BROKEN)
    m.unmount()
  })
})

describe('Icon Helper speaks Chinese (the SDK language machinery, book lang.md)', () => {
  it('IC-023 switching to 简体中文 turns the whole first screen Chinese', async () => {
    const { m } = await open()
    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    expect(m.text()).toContain('选择 SVG 文件')
    expect(m.text()).toContain('来源：暂无')
    expect(m.text()).toContain('把 .svg 拖进来、按「选择 SVG 文件」，或把源码粘贴到下面的输入框。')
    expect(document.documentElement.lang).toBe('zh-CN')
    m.unmount()
  })

  it('IC-024 a sentence already on screen re-paints in Chinese after the switch', async () => {
    const { m } = await open([null])
    await m.press('Pick an SVG file')
    expect(m.text()).toContain('No file was picked; nothing changed.')
    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    expect(m.text()).toContain('没有选择文件；什么都没变。')
    m.unmount()
  })

  it('IC-025 pure-module sentences are translated at display time too', async () => {
    const { m } = await open(['/out/icon.png'])
    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    await m.type('SVG 源码', GOOD_SVG)
    await m.settle()
    await m.type('PNG 边长', '4')
    await m.press('制作 icon.png')
    expect(m.text()).toContain('PNG 边长需在 8 与 1024 px 之间。')

    await m.type('SVG 源码', FOREIGN_SVG)
    await m.type('PNG 边长', '256')
    await m.settle()
    await m.press('制作 icon.png')
    expect(m.text()).toContain('画不了这个 SVG：它包含 foreignObject 或外部引用，浏览器不肯交出像素。')
    m.unmount()
  })

  it('IC-026 the language choice is remembered by this app alone', async () => {
    const { fake, m } = await open()
    await m.press('Settings')
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()

    const fake2 = makeFake([])
    fake2.settingsStore['lang'] = 'zh'
    const m2 = await mountUi(<AirshipIconApp api={fake2.api} />, { fake: fake2 })
    await m2.settle()
    expect(m2.text()).toContain('来源：暂无')
    m2.unmount()
  })
})

describe('Icon Helper settings view', () => {
  it('IC-027 "Settings" opens the view; its lines read in both languages and Back returns', async () => {
    const { m } = await open()
    await m.press('Settings')
    expect(m.field('Language')).not.toBeNull()
    expect(m.field('Theme')).not.toBeNull()
    expect(m.text()).toContain('Back')
    expect(m.text()).toContain('Version')

    await m.select('Language', 'zh')
    expect(m.text()).toContain('语言')
    expect(m.text()).toContain('主题')
    expect(m.text()).toContain('返回')
    expect(m.text()).toContain('版本')

    await m.press('返回')
    expect(m.text()).toContain('选择 SVG 文件')
    m.unmount()
  })

  it('IC-028 the version line reads the version the app package.json declares', async () => {
    const { m } = await open()
    await m.press('Settings')
    expect(m.text()).toContain(`Version ${pkg.version}`)
    expect(m.text().split(pkg.version).length - 1).toBe(1)

    await m.select('Language', 'zh')
    expect(m.text()).toContain(`版本 ${pkg.version}`)
    m.unmount()
  })

  it('IC-029 choosing Dark paints the document dark, and the choice survives a relaunch', async () => {
    const { fake, m } = await open()
    await m.press('Settings')
    await m.select('Theme', 'light')
    await m.settle()
    expect(document.documentElement.dataset.theme).toBe('light')

    await m.select('Theme', 'dark')
    await m.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
    // The mode lands in this app's own settings (window chrome family, like the title-bar button)
    expect(fake.settingsStore['theme']).toEqual({ mode: 'dark' })
    m.unmount()

    const fake2 = makeFake([])
    fake2.settingsStore['theme'] = { mode: 'dark' }
    const m2 = await mountUi(<AirshipIconApp api={fake2.api} />, { fake: fake2 })
    await m2.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
    m2.unmount()
  })
})
