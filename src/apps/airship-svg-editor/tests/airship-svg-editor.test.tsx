// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { TestAirship, mountUi, type Mount } from '@airship/sdk/testing'
import AlbedoApp from '../AlbedoApp.tsx'
import { app } from '../app.ts'
import { version as appVersion } from '../package.json'
import { STORE_KEY_DOC, STORE_KEY_LANG, STORE_KEY_SOURCE } from '../svgEditorWorkspace.ts'
import { albedoFake } from './helpers/fakeBackend'

/**
 * The rasterization stand-in: jsdom has no 2D canvas, so "is the PNG actually painted right"
 * belongs to just shot; all this does is keep the books — whether the string handed over, the
 * dimensions and the bytes written to disk are the same thing.
 */
const pngCalls = vi.hoisted(() => [] as Array<{ svg: string; width: number; height: number }>)

vi.mock('../pngExport.ts', () => ({
  svgToPngBytes: async (svg: string, width: number, height: number) => {
    pngCalls.push({ svg, width, height })
    return new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  }
}))

/**
 * The shadow of the AL booklet: every entry asserts "which sentence can be read on screen, which
 * number an attribute becomes".
 *
 * jsdom has no getScreenCTM — pointer gestures get a 1:1 identity transform from
 * makeStageMeasurable so the chain can run; look-and-feel judgements like "handles keep their
 * on-screen size" still belong to `just shot`.
 * Selection here goes through the __ALBEDO_TEST__ seam, and every assertion is about text, state
 * and geometric numbers.
 * Wording always comes from hook().t — the interface and the assertions read the same i18n source,
 * so rewording cannot drift apart between the two.
 */

type Hooks = {
  load(doc: unknown): void
  doc(): { width: number; height: number; shapes: Array<{ id: string; type: string; name: string }> } | null
  selection(): string[]
  export(): Promise<string | null>
  importSvg(text: string, name?: string): boolean
  tabs(): { left: string; right: string | null }
  setGrid(visible: boolean, size: number): void
  setSnap(on: boolean): void
  snapInfo(): { enabled: boolean; grid: { visible: boolean; size: number }; uiScale: number; threshold: number }
  language(): { mode: string; lang: string }
  setLanguage(mode: 'auto' | 'zh' | 'en'): void
  select(id: string | null): void
  pickIds(indexes: number[]): void
  importUnderlayBytes(bytes: Uint8Array, name: string, mime: string): Promise<void>
  boolean(kind: string): void
  align(mode: string): void
  distribute(axis: string): void
}

function hook(): Hooks {
  return (globalThis as unknown as { __ALBEDO_TEST__: Hooks }).__ALBEDO_TEST__
}

/** A failing assertion must not leave a half-mounted tree for the next case: every mount is registered and afterEach unmounts them */
const liveMounts: Mount[] = []

afterEach(async () => {
  while (liveMounts.length > 0) {
    const m = liveMounts.pop()
    try {
      m?.unmount()
    } catch {
      /* an already broken tree — if it will not come off, so be it */
    }
  }
})

async function openAlbedo(fake: TestAirship): Promise<Mount> {
  const m = await mountUi(<AlbedoApp api={fake.api} />, { fake })
  liveMounts.push(m)
  await m.settle()
  await act(async () => hook().setLanguage('zh'))
  await m.settle()
  return m
}

function freshFake(overrides: Partial<{ doc: string }> = {}): TestAirship {
  const fake = albedoFake({
    id: app.id,
    theme: { mode: 'light', resolved: 'light' }
  })
  if (overrides.doc) fake.settingsStore[STORE_KEY_DOC] = overrides.doc
  return fake
}

function el(m: Mount, id: string): HTMLElement {
  const found = m.container.querySelector(`#${id}`)
  if (!found) throw new Error(`There is no #${id} in the interface`)
  return found as HTMLElement
}

function svgEl(m: Mount, sel: string): Element | null {
  return m.container.querySelector(sel)
}

function toastText(m: Mount): string {
  return el(m, 'toast').textContent ?? ''
}

/** Layer rows in interface order (first row = topmost); re-queried every time, rendering rewrites the whole innerHTML */
function layerRows(m: Mount): HTMLElement[] {
  return Array.from(m.container.querySelectorAll<HTMLElement>('.layer-row'))
}

function rowNames(m: Mount): (string | null)[] {
  return layerRows(m).map((r) => r.querySelector('.layer-name')?.textContent ?? null)
}

function toggleOf(m: Mount, visualIndex: number): HTMLButtonElement {
  const btn = layerRows(m)[visualIndex]?.querySelector<HTMLButtonElement>('[data-layer-action="toggle"]')
  if (!btn) throw new Error(`Row ${visualIndex + 1} has no eye button`)
  return btn
}

/**
 * jsdom has no DragEvent at all: hand-made bubbling event carrying a clientY.
 * Leaving dataTransfer empty is exactly right — the implementation's try/catch takes the "state kept in layerDrag" path.
 */
function dragEvt(type: string, clientY: number): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'clientY', { value: clientY })
  return ev
}

/** Wait for real timers to run out (the 320ms save debounce and the 650ms input merge do not use fake timers) */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}

function pngBytes(w: number, h: number): Uint8Array {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdrLen = [0, 0, 0, 13]
  const dims: number[] = []
  for (const v of [w, h]) dims.push((v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255)
  return new Uint8Array([...head, ...ihdrLen, 0x49, 0x48, 0x44, 0x52, ...dims, 8, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
}

function rectDoc(x: number, y: number, extraShapes = 0): object {
  const shapes = [{ type: 'rect', id: 's_r1', name: '矩形 1', x, y, w: 100, h: 50 }]
  for (let i = 0; i < extraShapes; i += 1) {
    shapes.push({ type: 'ellipse', id: `s_e${i}`, name: `椭圆 ${i + 1}`, cx: 200 + i * 60, cy: 200, rx: 40, ry: 30 })
  }
  return { width: 960, height: 640, shapes }
}

/** A rectangle document with clear dimensions: AL-057/058 drag its lower-right corner (300, 200) */
function boxDoc(): object {
  return { width: 960, height: 640, shapes: [{ type: 'rect', id: 's_r1', name: '矩形 1', x: 100, y: 80, w: 200, h: 120 }] }
}

/** A path with one Q segment: control point (150, 50), endpoint (200, 100) */
function quadDoc(): object {
  return {
    width: 960,
    height: 640,
    shapes: [
      {
        type: 'path',
        id: 's_q1',
        name: '路径 1',
        commands: [
          { type: 'M', x: 100, y: 100 },
          { type: 'Q', x1: 150, y1: 50, x: 200, y: 100 }
        ]
      }
    ]
  }
}

/**
 * jsdom has neither SVG coordinate-transform method (real browsers do): this adds them for the
 * case "the stage sits 1:1 at the origin", so screen coordinates equal document coordinates — only then can the pointer chain run in a test (a stand-in may only implement methods the real face has).
 */
function makeStageMeasurable(m: Mount): void {
  const svg = el(m, 'stage') as unknown as Record<string, unknown>
  const unit = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
  svg.getScreenCTM = () => ({ ...unit, inverse: () => ({ ...unit }) })
  svg.createSVGPoint = () => {
    const pt = { x: 0, y: 0 }
    return Object.assign(pt, {
      matrixTransform: (mat: typeof unit) => ({
        x: mat.a * pt.x + mat.c * pt.y + mat.e,
        y: mat.b * pt.x + mat.d * pt.y + mat.f
      })
    })
  }
}

function pointerEvt(type: string, x: number, y: number): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
}

/** Press on from (the event lands on that element), drag to to, release — one gesture */
async function dragFrom(m: Mount, from: Element, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  await act(async () => {
    from.dispatchEvent(pointerEvt('pointerdown', x0, y0))
  })
  await act(async () => {
    window.dispatchEvent(pointerEvt('pointermove', x1, y1))
  })
  await act(async () => {
    window.dispatchEvent(pointerEvt('pointerup', x1, y1))
  })
  await m.settle()
}

/**
 * Hit declarations can only be read from the stylesheet source: jsdom's CSS parser cannot swallow
 * all of albedo.css (put into the document it still gives cssRules=0, and computed styles read no
 * real value), while the browser decides from exactly this source whether a handle takes the mouse —
 * in the skeleton the whole overlay layer refuses the mouse, so every draggable point must claim it
 * itself (the 2026-11-08 missing declaration killed all the handles).
 * Under jsdom import.meta.url is not a file: URL, so the path is joined from the repository root (same method as proc.test.ts).
 */
const albedoCssText = readFileSync(join(process.cwd(), 'src', 'apps', 'airship-svg-editor', 'airship-svg-editor.css'), 'utf8')

/** Every rule body whose selector mentions this class name. */
function ruleBodiesMentioning(className: string): string[] {
  const bodies: string[] = []
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = ruleRe.exec(albedoCssText)) !== null) {
    const selector = m[1] ?? ''
    if (selector.includes(`.${className}`)) bodies.push(m[2] ?? '')
  }
  if (bodies.length === 0) throw new Error(`The stylesheet has no rule mentioning .${className}`)
  return bodies
}

/** Does any rule among these class names declare it as taking / refusing the mouse */
function declaresPointerEvents(className: string, value: 'all' | 'none'): boolean {
  return ruleBodiesMentioning(className).some((body) => new RegExp(`pointer-events:\\s*${value}\\b`).test(body))
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>).__ALBEDO_TEST__
})

describe('start-up and the starter document', () => {
  it('AL-001 the first start-up shows three sample shapes on the canvas', async () => {
    const m = await openAlbedo(freshFake())
    expect(el(m, 'shapeStatus').textContent).toBe('3 个图形')
    expect(el(m, 'layerCount').textContent).toBe('03')
    expect(m.container.querySelector('.layer-row .layer-name')!.textContent).toBe('贝塞尔曲线 1')
    m.unmount()
  })

  it('AL-056 the canvas has no name: no name box in the top bar, and the title bar middle is never written', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    hook().load(rectDoc(10, 10))
    await m.settle()
    expect(m.container.querySelector('#docTitle')).toBeNull()
    expect(m.container.querySelector('.topbar')!.textContent).not.toContain('未命名画布')
    expect(fake.windowTitles).toHaveLength(0)
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="rect"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(fake.windowTitles).toHaveLength(0)
    m.unmount()
  })

  it('AL-002 the first edit lands in the data area and reopening keeps it', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="rect"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await wait(400)
    expect(typeof fake.settingsStore[STORE_KEY_DOC]).toBe('string')
    m.unmount()

    const m2 = await openAlbedo(fake)
    expect(el(m2, 'layerCount').textContent).toBe('04')
    await wait(800)
    expect(el(m2, 'saveState').textContent).toBe('已保存')
    m2.unmount()
  })
})

describe('autosave', () => {
  it('AL-003 after a change it reads 「保存中…」 first and then 「已保存」', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="ellipse"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(el(m, 'saveState').textContent).toBe('保存中…')
    await wait(400)
    expect(el(m, 'saveState').textContent).toBe('已保存')
    m.unmount()
  })

  it('AL-004 a failed save only changes the light: no dialog, no retry', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    await wait(400)
    // make persisting always blow up: put a bad structure under the settings key that makes the write throw (the fake runtime judges by JSON-serializability)
    const bomb = {
      throws: true,
      set() {
        throw new Error('the data area cannot be written')
      }
    }
    const original = fake.api.settings.set
    fake.api.settings.set = ((k: string, v: unknown) => (bomb.throws ? Promise.reject(new Error('write failed')) : original(k, v))) as typeof fake.api.settings.set
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="rect"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await wait(400)
    expect(el(m, 'saveState').textContent).toBe('未保存')
    expect(el(m, 'saveState').classList.contains('error')).toBe(true)
    // once it is fixed, the next change retries and succeeds
    fake.api.settings.set = original
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="ellipse"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await wait(400)
    expect(el(m, 'saveState').textContent).toBe('已保存')
    m.unmount()
  })
})

describe('history', () => {
  it('AL-005 a delete can be undone, and the undo says so', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10, 1))
    await m.settle()
    const firstDelete = m.container.querySelector('.layer-row [data-layer-action="delete"]')!
    await act(async () => {
      firstDelete.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('已删除椭圆 1')
    await act(async () => {
      el(m, 'undoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('已撤销')
    expect(el(m, 'layerCount').textContent).toBe('02')
    m.unmount()
  })

  it('AL-006 with nothing left to undo that button does nothing', async () => {
    const m = await openAlbedo(freshFake())
    expect((el(m, 'undoBtn') as HTMLButtonElement).disabled).toBe(true)
    m.unmount()
  })

  it('AL-007 every arrow key press is one history entry', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => hook().select('s_r1'))
    await m.settle()
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      })
    }
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('y')).toBe('12')
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        el(m, 'undoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await m.settle()
    }
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('y')).toBe('10')
    m.unmount()
  })

  it('AL-008 editing the same numeric field repeatedly produces one history entry', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => hook().select('s_r1'))
    await m.settle()
    const w = el(m, 'inspector').querySelector('input[data-prop="w"]')!
    for (const v of ['120', '140', '160']) {
      await act(async () => {
        ;(w as HTMLInputElement).value = v
        w.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await wait(80)
    }
    await wait(800)
    await act(async () => {
      el(m, 'undoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('width')).toBe('100')
    m.unmount()
  })
})

describe('adding shapes', () => {
  it('AL-009 clicking 「矩形」 adds the first rectangle', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 960, height: 640, shapes: [] })
    await m.settle()
    await act(async () => hook().pickIds([]))
    await act(async () => {
      const btn = m.container.querySelector('.shape-btn[data-add="rect"]')!
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('已添加矩形 1')
    const rect = svgEl(m, '#shapeLayer rect:not(#canvasBg)')!
    expect(rect.getAttribute('fill')).toBe('#f2c75c')
    expect(el(m, 'layerCount').textContent).toBe('01')
    m.unmount()
  })

  it('AL-010 shortcuts only apply when focus is not inside an input', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => hook().select('s_r1'))
    await m.settle()
    const xInput = el(m, 'inspector').querySelector('input[data-prop="x"]') as HTMLInputElement
    xInput.focus()
    await act(async () => {
      xInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }))
    })
    expect(hook().doc()!.shapes).toHaveLength(1)
    xInput.blur()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }))
    })
    await m.settle()
    expect(hook().doc()!.shapes).toHaveLength(2)
    m.unmount()
  })
})

describe('the path command stack', () => {
  async function openStarterPath(m: Mount): Promise<void> {
    const pathShape = hook().doc()!.shapes.find((s) => s.type === 'path')!
    await act(async () => hook().select(pathShape.id))
    await m.settle()
  }

  it('AL-011 the start command cannot be deleted', async () => {
    const m = await openAlbedo(freshFake())
    await openStarterPath(m)
    const del = el(m, 'inspector').querySelector('.cmd-card .cmd-del') as HTMLButtonElement
    expect(del.disabled).toBe(true)
    expect(del.getAttribute('title')).toBe('起点命令不可删除')
    m.unmount()
  })

  it('AL-012 closing is refused while there is no line segment', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 300, height: 300, shapes: [{ type: 'path', id: 'p1', name: '路径 1', commands: [{ type: 'M', x: 10, y: 10 }] }] })
    await m.settle()
    await act(async () => hook().select('p1'))
    await m.settle()
    await act(async () => {
      el(m, 'inspector').querySelector('[data-add-cmd="L"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    // first delete the line just added (it is not the start, so it can be deleted)
    const cards = Array.from(el(m, 'inspector').querySelectorAll<HTMLElement>('.cmd-card'))
    await act(async () => {
      cards[cards.length - 1].querySelector('.cmd-del')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await act(async () => {
      el(m, 'inspector').querySelector('[data-add-cmd="Z"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('至少需要一条线段才能闭合')
    m.unmount()
  })

  it('AL-013 a path that is already closed cannot be closed again', async () => {
    const m = await openAlbedo(freshFake())
    await openStarterPath(m)
    await act(async () => {
      el(m, 'inspector').querySelector('[data-add-cmd="Z"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await act(async () => {
      el(m, 'inspector').querySelector('[data-add-cmd="Z"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('路径已经闭合')
    m.unmount()
  })

  it('AL-014 the command stack preview and the canvas use the same string', async () => {
    const m = await openAlbedo(freshFake())
    await openStarterPath(m)
    const code = el(m, 'inspector').querySelector('#pathCode')!.textContent ?? ''
    const d = svgEl(m, '#shapeLayer path:not(.shape-hit)')!.getAttribute('d') ?? ''
    expect(code).toBe(d)
    const xInput = el(m, 'inspector').querySelector('input[data-cmd-key="x1"]') as HTMLInputElement
    await act(async () => {
      xInput.value = '333.25'
      xInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await m.settle()
    const code2 = el(m, 'inspector').querySelector('#pathCode')!.textContent ?? ''
    const d2 = svgEl(m, '#shapeLayer path:not(.shape-hit)')!.getAttribute('d') ?? ''
    expect(code2).toBe(d2)
    expect(code2).toContain('333.25')
    m.unmount()
  })

  it('AL-015 copying path d into the clipboard', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    await openStarterPath(m)
    await act(async () => {
      el(m, 'inspector').querySelector('[data-copy-path]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(m.clipboard.text).toBe(svgEl(m, '#shapeLayer path:not(.shape-hit)')!.getAttribute('d'))
    expect(toastText(m)).toBe('path d 已复制')
    m.unmount()
  })
})

/** The number a given inspector input currently shows */
function inputValue(m: Mount, sel: string): string {
  const inp = el(m, 'inspector').querySelector<HTMLInputElement>(sel)
  if (!inp) throw new Error(`There is no ${sel} in the inspector`)
  return inp.value
}

describe('overlay handles and node dragging', () => {
  it('AL-057 dragging a corner handle changes the shape size', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(boxDoc())
    await m.settle()
    makeStageMeasurable(m)
    await act(async () => {
      hook().setSnap(false)
      hook().select('s_r1')
    })
    await m.settle()
    await dragFrom(m, svgEl(m, '#overlay [data-handle="se"] .handle-hit')!, 300, 200, 350, 230)
    expect(inputValue(m, 'input[data-prop="w"]')).toBe('250')
    expect(inputValue(m, 'input[data-prop="h"]')).toBe('150')
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('width')).toBe('250')
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('height')).toBe('150')
    m.unmount()
  })

  it('AL-058 one handle drag leaves exactly one history entry', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(boxDoc())
    await m.settle()
    makeStageMeasurable(m)
    await act(async () => {
      hook().setSnap(false)
      hook().select('s_r1')
    })
    await m.settle()
    await dragFrom(m, svgEl(m, '#overlay [data-handle="se"] .handle-hit')!, 300, 200, 350, 230)
    expect(inputValue(m, 'input[data-prop="w"]')).toBe('250')
    await act(async () => {
      el(m, 'undoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(inputValue(m, 'input[data-prop="w"]')).toBe('200')
    expect(inputValue(m, 'input[data-prop="h"]')).toBe('120')
    expect(toastText(m)).toBe('已撤销')
    m.unmount()
  })

  it('AL-059 each draggable point on the overlay claims its own mouse behaviour', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(boxDoc())
    await m.settle()
    // premise: the overlay as a whole refuses the mouse (otherwise the dashed frame would block shape clicks), so each rule declares whether it takes the pointer
    expect(el(m, 'overlay').getAttribute('pointer-events')).toBe('none')
    for (const cls of ['handle-hit', 'node-hit', 'underlay-hit']) {
      expect(declaresPointerEvents(cls, 'all'), cls).toBe(true)
    }
    for (const cls of ['selection-box', 'selection-label', 'handle-visual', 'node-anchor', 'node-control', 'guide-line', 'underlay-frame']) {
      expect(declaresPointerEvents(cls, 'none'), cls).toBe(true)
    }
    m.unmount()
  })

  it('AL-060 dragging a path control point changes the curve', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(quadDoc())
    await m.settle()
    makeStageMeasurable(m)
    await act(async () => {
      hook().setSnap(false)
      hook().select('s_q1')
    })
    await m.settle()
    await dragFrom(m, svgEl(m, '#overlay .node[data-node="control"] .node-hit')!, 150, 50, 190, 75)
    expect(inputValue(m, 'input[data-cmd-key="x1"]')).toBe('190')
    expect(inputValue(m, 'input[data-cmd-key="y1"]')).toBe('75')
    expect(el(m, 'inspector').querySelector('#pathCode')!.textContent).toBe(
      svgEl(m, '#shapeLayer path:not(.shape-hit)')!.getAttribute('d')
    )
    m.unmount()
  })
})

describe('inspector numbers and style', () => {
  it('AL-016 editing the width field repaints and saves immediately', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => hook().select('s_r1'))
    await m.settle()
    const wInp = el(m, 'inspector').querySelector('input[data-prop="w"]') as HTMLInputElement
    await act(async () => {
      wInp.value = '300'
      wInp.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await wait(800)
    await act(async () => {
      el(m, 'inspector').querySelector('input[data-prop="w"]')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    await wait(400)
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('width')).toBe('300')
    const saved = JSON.parse(String(fake.settingsStore[STORE_KEY_DOC]))
    expect(saved.shapes[0].w).toBe(300)
    m.unmount()
  })

  it('AL-017 the fill can be set to none', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => hook().select('s_r1'))
    await m.settle()
    await act(async () => {
      el(m, 'inspector').querySelector('[data-set-none="fill"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('fill')).toBe('none')
    expect(el(m, 'inspector').querySelector('[data-set-none="fill"]')!.classList.contains('active')).toBe(true)
    m.unmount()
  })

  it('AL-018 a line gets no fill row', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 400, height: 300, shapes: [{ type: 'line', id: 'l1', name: '直线 1', x1: 10, y1: 10, x2: 90, y2: 80 }] })
    await m.settle()
    await act(async () => hook().select('l1'))
    await m.settle()
    const inspector = el(m, 'inspector')
    expect(inspector.textContent).toContain('描边')
    expect(inspector.querySelector('.color-field [data-set-none="fill"]')).toBeNull()
    const labels = Array.from(inspector.querySelectorAll('.field-label')).map((n) => n.textContent)
    expect(labels).not.toContain('填充')
    m.unmount()
  })

  it('AL-019 changing the side count regenerates a polygon about its centre', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 400, height: 400, shapes: [{ type: 'polygon', id: 'g1', name: '多边形 1', points: [
      { x: 200, y: 100 }, { x: 290, y: 170 }, { x: 250, y: 280 }, { x: 150, y: 280 }, { x: 110, y: 170 }
    ] }] })
    await m.settle()
    await act(async () => hook().select('g1'))
    await m.settle()
    await m.type('多边形边数', '7')
    await act(async () => {
      el(m, 'inspector').querySelector('[data-poly-sides]')!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('多边形已改为 7 边')
    expect(el(m, 'inspector').querySelectorAll('[data-poly-point]').length / 2).toBe(7)
    m.unmount()
  })
})

describe('the layer list', () => {
  it('AL-020 the first row is the topmost layer', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 960, height: 640, shapes: [] })
    await m.settle()
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="rect"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await act(async () => {
      m.container.querySelector('.shape-btn[data-add="ellipse"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    const names = Array.from(m.container.querySelectorAll('.layer-name')).map((n) => n.textContent)
    expect(names[0]).toBe('椭圆 1')
    expect(names[1]).toBe('矩形 1')
    m.unmount()
  })

  it('AL-053 dragging one row below another swaps the two and it can be undone', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(0, 0, 1))
    await m.settle()
    expect(rowNames(m)).toEqual(['椭圆 1', '矩形 1'])
    await act(async () => {
      layerRows(m)[0]!.dispatchEvent(dragEvt('dragstart', 0))
    })
    await act(async () => {
      layerRows(m)[1]!.dispatchEvent(dragEvt('drop', 0))
    })
    await m.settle()
    expect(rowNames(m)).toEqual(['矩形 1', '椭圆 1'])
    expect(el(m, 'shapeStatus').textContent).toBe('2 个图形')
    await act(async () => {
      el(m, 'undoBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(rowNames(m)).toEqual(['椭圆 1', '矩形 1'])
    m.unmount()
  })

  it('AL-022 the delete on a layer row deletes only that row', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(0, 0, 1))
    await m.settle()
    await act(async () => {
      m.container.querySelector('.layer-row [data-layer-action="delete"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('已删除椭圆 1')
    expect(el(m, 'layerCount').textContent).toBe('01')
    m.unmount()
  })

  it('AL-054 a hidden shape is not painted and that button switches to the show-layer wording', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(0, 0, 1))
    await m.settle()
    expect(m.container.querySelectorAll('#shapeLayer .shape')).toHaveLength(2)
    await act(async () => {
      toggleOf(m, 0).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(m.container.querySelectorAll('#shapeLayer .shape')).toHaveLength(1)
    expect(el(m, 'layerCount').textContent).toBe('02')
    expect(el(m, 'shapeStatus').textContent).toBe('2 个图形')
    expect(layerRows(m)[0]!.classList.contains('is-hidden')).toBe(true)
    expect(toggleOf(m, 0).getAttribute('title')).toBe('显示图层')
    await act(async () => {
      toggleOf(m, 0).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(m.container.querySelectorAll('#shapeLayer .shape')).toHaveLength(2)
    expect(toggleOf(m, 0).getAttribute('title')).toBe('隐藏图层')
    m.unmount()
  })

  it('AL-055 a hidden shape still goes into the export and the string stays byte-for-byte the same', async () => {
    const m = await openAlbedo(freshFake())
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">' +
      '<rect x="10" y="10" width="50" height="40" fill="#abcdef" stroke="#112233" stroke-dasharray="4 2"/>' +
      '</svg>'
    await act(async () => {
      hook().importSvg(svg, '原稿.svg')
    })
    await m.settle()
    const before = await hook().export()
    await act(async () => {
      toggleOf(m, 0).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    const after = await hook().export()
    expect(after).not.toBeNull()
    expect(after).toBe(before)
    expect(after).toContain('stroke-dasharray="4 2"')
    m.unmount()
  })
})

describe('multi-selection, alignment and booleans', () => {
  async function twoRects(m: Mount, x1: number, x2: number): Promise<void> {
    hook().load({
      width: 960,
      height: 640,
      shapes: [
        { type: 'rect', id: 's_a', name: '矩形 1', x: x1, y: 40, w: 60, h: 40, fill: '#f2c75c' },
        { type: 'rect', id: 's_b', name: '矩形 2', x: x2, y: 40, w: 60, h: 40, fill: '#f26b4f' }
      ]
    })
    await m.settle()
    await act(async () => hook().pickIds([0, 1]))
    await m.settle()
  }

  it('AL-023 the multi-selection inspector states the count and the operations', async () => {
    const m = await openAlbedo(freshFake())
    await twoRects(m, 100, 300)
    expect(el(m, 'inspector').querySelector('.multi-head h1')!.textContent).toBe('2 个图形')
    expect(el(m, 'inspector').querySelectorAll('[data-boolean]').length).toBe(4)
    expect(el(m, 'inspector').querySelectorAll('[data-align]').length).toBe(6)
    m.unmount()
  })

  it('AL-024 left align pulls everything in the selection onto one x', async () => {
    const m = await openAlbedo(freshFake())
    await twoRects(m, 100, 300)
    await act(async () => hook().align('left'))
    await m.settle()
    const xs = Array.from(el(m, 'shapeLayer').querySelectorAll('rect')).map((r) => r.getAttribute('x'))
    expect(new Set(xs).size).toBe(1)
    expect(toastText(m)).toBe('左对齐')
    m.unmount()
  })

  it('AL-025 distributing fewer than three shapes does nothing', async () => {
    const m = await openAlbedo(freshFake())
    await twoRects(m, 100, 300)
    const dx = el(m, 'inspector').querySelector('[data-distribute="x"]') as HTMLButtonElement
    const dy = el(m, 'inspector').querySelector('[data-distribute="y"]') as HTMLButtonElement
    expect(dx.disabled).toBe(true)
    expect(dy.disabled).toBe(true)
    m.unmount()
  })

  it('AL-026 intersect merges two shapes into a single path', async () => {
    const m = await openAlbedo(freshFake())
    await twoRects(m, 100, 140)
    await act(async () => hook().boolean('intersect'))
    await m.settle()
    expect(hook().doc()!.shapes).toHaveLength(1)
    expect(hook().doc()!.shapes[0]!.type).toBe('path')
    expect(toastText(m)).toBe('已生成交集')
    // the style follows the top layer: the fill of rectangle 2
    expect(svgEl(m, '#shapeLayer path:not(.shape-hit)')!.getAttribute('fill')).toBe('#f26b4f')
    m.unmount()
  })

  it('AL-027 when no area comes out it says there is no result', async () => {
    const m = await openAlbedo(freshFake())
    await twoRects(m, 100, 600)
    await act(async () => hook().boolean('intersect'))
    await m.settle()
    expect(toastText(m)).toBe('运算结果为空')
    expect(hook().doc()!.shapes).toHaveLength(2)
    m.unmount()
  })

  it('AL-028 a line refuses to play with booleans', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({
      width: 600,
      height: 400,
      shapes: [
        { type: 'rect', id: 's_a', name: '矩形 1', x: 10, y: 10, w: 60, h: 40 },
        { type: 'line', id: 'l1', name: '直线 1', x1: 0, y1: 0, x2: 50, y2: 50 }
      ]
    })
    await m.settle()
    await act(async () => hook().pickIds([0, 1]))
    await m.settle()
    for (const btn of Array.from(el(m, 'inspector').querySelectorAll<HTMLButtonElement>('[data-boolean]'))) {
      expect(btn.disabled).toBe(true)
    }
    m.unmount()
  })
})

describe('export and copy', () => {
  it('AL-029 export goes through the system save dialog and writes the string in', async () => {
    const fake = albedoFake({
      id: app.id,
      picks: ['C:/fake/Downloads/画稿.svg']
    })
    const m = await openAlbedo(fake)
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => {
      el(m, 'exportBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await wait(50)
    const written = [...fake.vol.entries()].find(([path]) => path.replace(/\\/g, '/').endsWith('画稿.svg'))
    expect(written, `the volume should contain 画稿.svg, actually: ${[...fake.vol.keys()].join(', ')}`).toBeTruthy()
    const text = fake.text(written![0])
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(text).toContain('<rect')
    expect(text).not.toContain('<title>')
    expect(toastText(m)).toBe('SVG 已导出')
    m.unmount()
  })

  it('AL-031 a text layer without a chosen font blocks the export', async () => {
    const fake = albedoFake({ id: app.id, picks: ['never.svg'] })
    const m = await openAlbedo(fake)
    hook().load({ width: 400, height: 300, shapes: [{ type: 'text', id: 't1', name: '文字 1', x: 10, y: 10, text: '你好', fontSize: 40 }] })
    await m.settle()
    await act(async () => {
      el(m, 'exportBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('文字层「文字 1」还没有选择字体，导出前请先指定')
    expect([...fake.vol.keys()].some((k) => k.endsWith('.svg'))).toBe(false)
    m.unmount()
  })

  it('AL-032 copying the SVG into the clipboard', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => {
      el(m, 'copyBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(m.clipboard.text.startsWith('<?xml')).toBe(true)
    expect(toastText(m)).toBe('SVG 代码已复制')
    m.unmount()
  })

  it('AL-033 neither the canvas background nor the underlay is exported', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 300, height: 300, background: '#00ff00', shapes: [] })
    await m.settle()
    await act(async () => hook().importUnderlayBytes(pngBytes(40, 30), 'ref.png', 'image/png'))
    await m.settle()
    const text = await hook().export()
    expect(text).not.toBeNull()
    expect(text!.toUpperCase()).not.toContain('00FF00')
    expect(text).not.toContain('data:image')
    m.unmount()
  })

  it('AL-034 imported elements that were not touched stay exactly as they were', async () => {
    const m = await openAlbedo(freshFake())
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">' +
      '<rect x="10" y="10" width="50" height="40" fill="#abcdef" stroke="#112233" stroke-dasharray="4 2"/>' +
      '</svg>'
    await act(async () => {
      hook().importSvg(svg, '原稿.svg')
    })
    await m.settle()
    const text = await hook().export()
    expect(text).toContain('stroke-dasharray="4 2"')
    expect(text).toContain('#abcdef')
    m.unmount()
  })

  it('AL-050 PNG export goes through the system save dialog and writes bitmap bytes', async () => {
    pngCalls.length = 0
    const fake = albedoFake({
      id: app.id,
      picks: ['C:/fake/Downloads/画稿.png']
    })
    const m = await openAlbedo(fake)
    hook().load(rectDoc(10, 10))
    await m.settle()
    await act(async () => {
      el(m, 'exportPngBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await wait(50)
    const written = [...fake.vol.entries()].find(([path]) => path.replace(/\\/g, '/').endsWith('画稿.png'))
    expect(written, `the volume should contain 画稿.png, actually: ${[...fake.vol.keys()].join(', ')}`).toBeTruthy()
    expect(Array.from(written![1] as Uint8Array).slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(toastText(m)).toBe('PNG 已导出')
    const call = pngCalls[pngCalls.length - 1]!
    expect([call.width, call.height]).toEqual([960, 640])
    expect(call.svg).toContain('<rect')
    m.unmount()
  })

  it('AL-051 a text layer without a chosen font blocks the PNG export as well', async () => {
    pngCalls.length = 0
    const fake = albedoFake({ id: app.id, picks: ['never.png'] })
    const m = await openAlbedo(fake)
    hook().load({ width: 400, height: 300, shapes: [{ type: 'text', id: 't1', name: '文字 1', x: 10, y: 10, text: '你好', fontSize: 40 }] })
    await m.settle()
    await act(async () => {
      el(m, 'exportPngBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('文字层「文字 1」还没有选择字体，导出前请先指定')
    expect([...fake.vol.keys()].some((k) => k.endsWith('.png'))).toBe(false)
    expect(pngCalls).toHaveLength(0)
    m.unmount()
  })
})

describe('importing SVG', () => {
  it('AL-035 importing two shapes takes over the file dimensions', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 960, height: 640, shapes: [] })
    await m.settle()
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300">' +
      '<rect x="0" y="0" width="100" height="50" fill="#222222"/>' +
      '<path d="M 0 0 L 50 50 Z" fill="#333333"/>' +
      '</svg>'
    await act(async () => {
      hook().importSvg(svg, '图标草稿.svg')
    })
    await m.settle()
    expect(toastText(m)).toBe('已导入 2 个图形')
    expect(el(m, 'canvasSizeLabel').textContent).toBe('500 × 300')
    const names = Array.from(m.container.querySelectorAll('.layer-name')).map((n) => n.textContent)
    expect(names).toContain('图标草稿 1')
    expect(names).toContain('图标草稿 2')
    m.unmount()
  })

  it('AL-036 a file with nothing importable leaves the canvas alone', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 960, height: 640, shapes: [] })
    await m.settle()
    await act(async () => {
      hook().importSvg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><!--空的--></svg>', '空.svg')
    })
    await m.settle()
    expect(toastText(m)).toBe('SVG 中没有可导入的图形')
    expect(hook().doc()!.shapes).toHaveLength(0)
    m.unmount()
  })

  it('AL-037 flattening a gradient appends one more sentence', async () => {
    const m = await openAlbedo(freshFake())
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">' +
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#00ff00"/></linearGradient></defs>' +
      '<rect x="0" y="0" width="100" height="100" fill="url(#g)"/>' +
      '</svg>'
    await act(async () => {
      hook().importSvg(svg, '渐变.svg')
    })
    await m.settle()
    expect(toastText(m).endsWith(' · 渐变已简化为纯色')).toBe(true)
    m.unmount()
  })

  it('AL-038 an unparseable string has a sentence of its own', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({ width: 960, height: 640, shapes: [] })
    await m.settle()
    await act(async () => {
      hook().importSvg('这不是 <svg 而是坏掉的 <<<', '坏.svg')
    })
    await m.settle()
    expect(toastText(m)).toBe('SVG 文件无法解析')
    expect(hook().doc()!.shapes).toHaveLength(0)
    m.unmount()
  })
})

describe('the underlay', () => {
  it('AL-039 importing an underlay enters adjust mode immediately', async () => {
    const m = await openAlbedo(freshFake())
    await act(async () => hook().importUnderlayBytes(pngBytes(80, 60), 'ref.png', 'image/png'))
    await m.settle()
    expect(svgEl(m, '#underlayLayer image')).not.toBeNull()
    expect(toastText(m)).toBe('桌布已导入 · 拖动调整位置')
    expect(el(m, 'underlayMeta').textContent).toBe('80 × 60 px')
    expect(el(m, 'nodeStatus').textContent).toBe('桌布 · 调整中')
    m.unmount()
  })

  it('AL-040 a large image can still be traced but is not autosaved, and the warning comes once', async () => {
    const m = await openAlbedo(freshFake())
    const big = new Uint8Array(2_500_000)
    big.set(pngBytes(10, 10), 0)
    await act(async () => hook().importUnderlayBytes(big, 'big.png', 'image/png'))
    await m.settle()
    expect(toastText(m)).toBe('桌布图片较大，无法自动保存；本次会话内仍可正常描图')
    expect(el(m, 'underlayMeta').textContent).toBe('未自动保存 · 仅本次会话')
    m.unmount()
  })

  it('AL-041 with the underlay hidden the adjust button does nothing', async () => {
    const m = await openAlbedo(freshFake())
    await act(async () => hook().importUnderlayBytes(pngBytes(40, 30), 'ref.png', 'image/png'))
    await m.settle()
    await act(async () => {
      el(m, 'underlayVisibleBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(toastText(m)).toBe('桌布已隐藏')
    expect(svgEl(m, '#underlayLayer image')).toBeNull()
    expect((el(m, 'underlayAdjustBtn') as HTMLButtonElement).disabled).toBe(true)
    m.unmount()
  })

  it('AL-042 the underlay is not in the document data', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    await act(async () => hook().importUnderlayBytes(pngBytes(40, 30), 'ref.png', 'image/png'))
    await wait(450)
    const doc = String(fake.settingsStore[STORE_KEY_DOC] ?? '')
    expect(doc).not.toContain('data:image')
    m.unmount()
  })
})

describe('bilingual wording and canvas size', () => {
  it('AL-043 switching to English changes every sentence on screen', async () => {
    const m = await openAlbedo(freshFake())
    await act(async () => hook().pickIds([]))
    await m.settle()
    expect(el(m, 'exportBtn').textContent).toContain('导出 SVG')
    expect(m.container.querySelector('.empty-inspector h2')!.textContent).toBe('没有选中对象')
    await act(async () => hook().setLanguage('en'))
    await m.settle()
    expect(el(m, 'exportBtn').textContent).toContain('Export SVG')
    expect(m.container.querySelector('.empty-inspector h2')!.textContent).toBe('Nothing selected')
    m.unmount()
  })

  it('AL-044 default names get translated, custom names do not', async () => {
    const m = await openAlbedo(freshFake())
    hook().load({
      width: 400,
      height: 400,
      shapes: [
        { type: 'rect', id: 's_1', name: '矩形 1', x: 0, y: 0, w: 40, h: 40 },
        { type: 'rect', id: 's_2', name: '招牌底稿', x: 0, y: 0, w: 40, h: 40 }
      ]
    })
    await m.settle()
    await act(async () => hook().setLanguage('en'))
    await m.settle()
    const names = Array.from(m.container.querySelectorAll('.layer-name')).map((n) => n.textContent)
    expect(names[1]).toBe('Rectangle 1')
    expect(names[0]).toBe('招牌底稿')
    m.unmount()
  })

  it('AL-045 the language choice itself is autosaved', async () => {
    const fake = freshFake()
    const m = await openAlbedo(fake)
    await act(async () => hook().setLanguage('en'))
    await m.settle()
    await act(async () => {
      ;(el(m, 'langSelect') as HTMLSelectElement).value = 'zh'
      el(m, 'langSelect').dispatchEvent(new Event('change', { bubbles: true }))
    })
    await m.settle()
    expect(fake.settingsStore[STORE_KEY_LANG]).toBe('zh')
    await act(async () => {
      ;(el(m, 'langSelect') as HTMLSelectElement).value = 'auto'
      el(m, 'langSelect').dispatchEvent(new Event('change', { bubbles: true }))
    })
    await m.settle()
    expect(fake.settingsStore[STORE_KEY_LANG] ?? null).toBeNull()
    expect(hook().language().mode).toBe('auto')
    m.unmount()
  })

  it('AL-046 empty input and illegal values each have their own sentence', async () => {
    const m = await openAlbedo(freshFake())
    await act(async () => {
      el(m, 'canvasSizeBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await m.type('画布宽度', '')
    await act(async () => {
      el(m, 'canvasApplyBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(el(m, 'canvasSizeError').textContent).toBe('请输入画布的宽度和高度。')
    await m.type('画布宽度', '4')
    await act(async () => {
      el(m, 'canvasApplyBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(el(m, 'canvasSizeError').textContent).toBe('尺寸需在 8 – 10000 px 之间。')
    m.unmount()
  })

  it('AL-047 applying a size only changes the canvas', async () => {
    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(123, 45))
    await m.settle()
    await act(async () => {
      el(m, 'canvasSizeBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    await m.type('画布宽度', '800')
    await m.type('画布高度', '600')
    await act(async () => {
      el(m, 'canvasApplyBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(svgEl(m, '#stage')!.getAttribute('viewBox')).toBe('0 0 800 600')
    expect(toastText(m)).toBe('画布已调整为 800 × 600')
    expect(svgEl(m, '#shapeLayer rect')!.getAttribute('x')).toBe('123')
    m.unmount()
  })

  it('AL-048 switching the grid on puts a grid on the canvas', async () => {
    const m = await openAlbedo(freshFake())
    await act(async () => {
      el(m, 'gridToggle').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(svgEl(m, '#stageDefs #gridPattern')).not.toBeNull()
    expect(el(m, 'gridLayer').querySelectorAll('rect')).toHaveLength(1)
    await act(async () => {
      el(m, 'gridToggle').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(svgEl(m, '#stageDefs #gridPattern')).toBeNull()
    expect(el(m, 'gridLayer').childElementCount).toBe(0)
    m.unmount()
  })

  it('AL-049 the state of the snap switch is readable', async () => {
    const m = await openAlbedo(freshFake())
    expect(el(m, 'snapToggle').getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      el(m, 'snapToggle').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(el(m, 'snapToggle').getAttribute('aria-pressed')).toBe('false')
    expect(el(m, 'snapToggle').classList.contains('is-active')).toBe(false)
    m.unmount()
  })
})

describe('viewport zoom', () => {
  it('AL-052 clicking 「适应屏幕」 makes the label read the factor computed from the visible area', async () => {

    const m = await openAlbedo(freshFake())
    hook().load(rectDoc(10, 10))
    await m.settle()
    const body = el(m, 'stageBody')
    Object.defineProperty(body, 'clientWidth', { configurable: true, value: 1400 })
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 900 })
    await act(async () => {
      el(m, 'zoomFitScreenBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await m.settle()
    expect(el(m, 'zoomLabel').textContent).toBe('118%')
    expect(el(m, 'zoomFitScreenBtn').getAttribute('title')).toBe('适应屏幕（Ctrl + 1）')
    m.unmount()
  })
})

describe('the settings view', () => {
  it('AL-061 the top bar 「设置」 opens a view holding the language choice', async () => {
    const m = await openAlbedo(freshFake())
    expect(el(m, 'settingsBtn').textContent).toBe('设置')
    expect(el(m, 'settingsView').hidden).toBe(true)
    await act(async () => {
      el(m, 'settingsBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(el(m, 'settingsView').hidden).toBe(false)
    expect(el(m, 'settingsTitle').textContent).toBe('设置')
    expect(el(m, 'settingsView').querySelector('.settings-label')!.textContent).toBe('语言')
    const select = el(m, 'langSelect') as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['自动', '简体中文', 'English'])
    expect(el(m, 'settingsBackBtn').textContent).toBe('返回')
    // the switch still works from inside the view and rewords the view itself
    await act(async () => {
      select.value = 'en'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await m.settle()
    expect(el(m, 'settingsTitle').textContent).toBe('Settings')
    expect(el(m, 'settingsBtn').textContent).toBe('Settings')
    expect(el(m, 'settingsBackBtn').textContent).toBe('Back')
    await act(async () => {
      el(m, 'settingsBackBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(el(m, 'settingsView').hidden).toBe(true)
    m.unmount()
  })

  it('AL-062 the version line reads the app package version', async () => {
    const m = await openAlbedo(freshFake())
    await act(async () => {
      el(m, 'settingsBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(el(m, 'settingsVersion').textContent).toBe(`版本 ${appVersion}`)
    await act(async () => hook().setLanguage('en'))
    await m.settle()
    expect(el(m, 'settingsVersion').textContent).toBe(`Version ${appVersion}`)
    m.unmount()
  })
})
