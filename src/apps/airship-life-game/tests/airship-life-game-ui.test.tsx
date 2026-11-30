// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { TestAirship } from '@airship/sdk/testing'
import { mountUi, type Mount } from '@airship/sdk/testing'
import LifeApp from '../LifeApp'
import { GROUPS, PATTERNS } from '../patterns'
import appPkg from '../package.json'

/**
 * The "visible on the UI" half of the LF booklet (the simulation and library half lives in
 * rules.test.ts).
 *
 * jsdom has no 2D context — not one pixel of the grid can be drawn — so this file asserts only
 * text, stop selection states, and generation counting; "is the grid extent visible" belongs to
 * `just shot`. Pixels per cell are computed from the viewport; jsdom measures 0 → it falls to the
 * minimum of 1 pixel, so the painting cases read that number back from the stat line before
 * computing coordinates — nothing hardcoded.
 */

async function open(): Promise<Mount> {
  const fake = new TestAirship({ id: 'airship-life-game' })
  const m = await mountUi(<LifeApp />, { fake })
  await m.settle()
  return m
}

function stat(m: Mount): string {
  return (m.field('stat')?.textContent ?? '').trim()
}

/** The pixels-per-cell the stat line names */
function cellPx(m: Mount): number {
  return Number(stat(m).match(/(\d+) px\/cell/)?.[1] ?? 0)
}

/** Let real time pass (play uses setInterval, not fake timers) */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}

async function canvasEvent(m: Mount, type: string, init: Record<string, unknown>): Promise<void> {
  const canvas = m.container.querySelector('canvas')
  if (!canvas) throw new Error('no grid on the UI')
  await act(async () => {
    canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }))
  })
}

/** Hold the left button and drag from one cell to another (coordinates use the stat line's px/cell) */
async function drag(m: Mount, from: [number, number], to: [number, number]): Promise<void> {
  const px = cellPx(m)
  const point = ([x, y]: [number, number]) => ({ clientX: x * px + px / 2, clientY: y * px + px / 2 })
  await canvasEvent(m, 'mousedown', { ...point(from), button: 0 })
  await canvasEvent(m, 'mousemove', { ...point(to), button: 0 })
  await act(async () => {
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await m.settle()
}

async function clear(m: Mount): Promise<void> {
  await m.pressIn('[data-test="clear"]')
}

/** The settings view: opened from the bar, closed by Back — the language switcher lives inside it */
async function openSettings(m: Mount): Promise<void> {
  await m.pressIn('[data-test="settings"]')
}

async function closeSettings(m: Mount): Promise<void> {
  await m.pressIn('[data-test="settings-close"]')
}

/** Accordion: expand the group a wanted pattern lives in (leave it alone if already open) */
async function showGroup(m: Mount, group: string): Promise<void> {
  const head = m.field(`group-${group}`)
  if (head?.getAttribute('aria-expanded') !== 'true') await m.pressIn(`[data-test="group-${group}"]`)
}

describe('The grid and how big a cell is (LF-001 / LF-026 / LF-005)', () => {
  it('LF-001 The stat line names the current grid and how big a cell is', async () => {
    const m = await open()
    expect(stat(m)).toContain('Grid 100×100')
    expect(stat(m)).toMatch(/\d+ px\/cell/)
    // The old "画布 1000×1000" layer of wording is gone wholesale (kept verbatim: the retired literal IS the criterion)
    expect(m.text()).not.toContain('画布 1000×1000')
    m.unmount()
  })

  it('LF-026 The canvas side is cell count × px/cell, and no pixel-stop keys remain on the UI', async () => {
    const m = await open()
    const canvas = m.container.querySelector('canvas') as HTMLElement
    const px = cellPx(m)
    expect(px).toBeGreaterThan(0)
    expect(canvas.style.width).toBe(`${100 * px}px`)
    expect(canvas.style.height).toBe(`${100 * px}px`)
    // The whole zoom family is deleted: no 「适应」 (retired literal kept as the criterion), no 4px/8px/16px/32px
    for (const gone of ['fit', '4', '8', '16', '32']) expect(m.field(`zoom-${gone}`)).toBeNull()
    expect(m.text()).not.toContain('适应')
    m.unmount()
  })

  it('LF-005 Changing grid size is a restart: new cell count, generation 0, a running sim stops', async () => {
    const m = await open()
    await m.pressIn('[data-test="grid-200"]')
    expect(stat(m)).toContain('Grid 200×200')
    expect(stat(m)).toContain('Gen 0 · Alive 5')
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    expect(m.text()).toContain('Switched to a 200×200 grid — starting over at generation 0')
    expect(m.field('grid-200')?.getAttribute('aria-pressed')).toBe('true')
    expect(m.field('grid-100')?.getAttribute('aria-pressed')).toBe('false')
    expect(m.field('grid-300')?.getAttribute('aria-pressed')).toBe('false')
    // After switching, px/cell is recomputed from the viewport; the canvas side still equals cell count × it
    const canvas = m.container.querySelector('canvas') as HTMLElement
    expect(canvas.style.width).toBe(`${200 * cellPx(m)}px`)
    m.unmount()
  })
})

describe('Generations move forward (LF-010 / LF-011 / LF-012)', () => {
  it('LF-010 One step adds one generation and the picture really advances one generation', async () => {
    const m = await open()
    await showGroup(m, 'oscillator')
    await m.pressIn('[data-test="pattern-blinker"]')
    expect(stat(m)).toContain('Gen 0 · Alive 3')
    await m.pressIn('[data-test="step"]')
    expect(stat(m)).toContain('Gen 1 · Alive 3')
    await m.pressIn('[data-test="step"]')
    expect(stat(m)).toContain('Gen 2 · Alive 3')
    m.unmount()
  })

  it('LF-011 Play runs on its own at the stop\'s pace; pause freezes on the current generation', async () => {
    const m = await open()
    await showGroup(m, 'oscillator')
    await m.pressIn('[data-test="pattern-blinker"]')
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    await m.pressIn('[data-test="play"]')
    expect(m.field('play')?.getAttribute('title')).toBe('Pause')
    await wait(500)
    const running = Number(stat(m).match(/Gen (\d+) /)?.[1] ?? 0)
    expect(running).toBeGreaterThan(0)
    await m.pressIn('[data-test="play"]')
    expect(m.field('play')?.getAttribute('title')).toBe('Play')
    await wait(300)
    expect(stat(m)).toContain(`Gen ${running} `)
    m.unmount()
  })

  it('LF-012 When everything dies no one has to watch: it stops itself and says a line', async () => {
    const m = await open()
    await clear(m)
    await drag(m, [10, 10], [10, 10])
    expect(stat(m)).toContain('Alive 1')
    await m.pressIn('[data-test="play"]')
    await wait(500)
    expect(stat(m)).toContain('Alive 0')
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    expect(m.text()).toContain('All cells died — stopping.')
    m.unmount()
  })
})

describe('The edge stop (LF-029)', () => {
  it('LF-029 The edge has two keys, wrap lit by default, and switching clears neither the grid nor the generation', async () => {
    const m = await open()
    expect(m.field('edge-wrap')?.getAttribute('aria-pressed')).toBe('true')
    expect(m.field('edge-wall')?.getAttribute('aria-pressed')).toBe('false')
    await drag(m, [1, 1], [3, 1])
    await m.pressIn('[data-test="step"]')
    await m.pressIn('[data-test="step"]')
    const before = stat(m)
    await m.pressIn('[data-test="edge-wall"]')
    expect(m.field('edge-wall')?.getAttribute('aria-pressed')).toBe('true')
    expect(m.field('edge-wrap')?.getAttribute('aria-pressed')).toBe('false')
    // Switching changes how the NEXT step counts neighbors, not what's drawn now
    expect(stat(m)).toBe(before)
    m.unmount()
  })
})

describe('The player paints the starting pattern (LF-013 / LF-014 / LF-015 / LF-016)', () => {
  it('LF-013 Pressing on a dead cell makes the whole stroke paint live', async () => {
    const m = await open()
    await clear(m)
    await drag(m, [1, 1], [3, 1])
    expect(stat(m)).toContain('Gen 0 · Alive 3')
    m.unmount()
  })

  it('LF-014 Pressing on a live cell makes the whole stroke erase', async () => {
    const m = await open()
    await clear(m)
    await drag(m, [1, 1], [3, 1])
    await drag(m, [2, 1], [3, 1])
    expect(stat(m)).toContain('Alive 1')
    m.unmount()
  })

  it('LF-015 Clearing the grid resets the generation and the running key together', async () => {
    const m = await open()
    await clear(m)
    await drag(m, [1, 1], [3, 1])
    await m.pressIn('[data-test="play"]')
    await wait(200)
    await clear(m)
    expect(stat(m)).toContain('Gen 0 · Alive 0')
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    expect(m.text()).toContain('Grid cleared.')
    m.unmount()
  })

  it('LF-016 The random click restarts at generation 0, and it isn\'t empty', async () => {
    const m = await open()
    await clear(m)
    await drag(m, [1, 1], [2, 2])
    await m.pressIn('[data-test="random"]')
    const cells = Number(stat(m).match(/Alive (\d+)/)?.[1] ?? 0)
    expect(stat(m)).toContain('Gen 0')
    expect(cells).toBeGreaterThan(0)
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    expect(m.text()).toContain('Scattered a random field — starting over at generation 0')
    m.unmount()
  })
})

describe('The classic-pattern accordion (LF-017 / LF-027 / LF-023 / LF-024)', () => {
  it('LF-017 The library is an accordion: the five group headers appear in order, one group open at a time', async () => {
    const m = await open()
    const html = m.html()
    let last = -1
    for (const group of GROUPS) {
      const head = m.field(`group-${group.id}`)
      expect(head, `group "${group.name}" needs a header`).not.toBeNull()
      const at = html.indexOf(`>${group.name}<`)
      expect(at, `group "${group.name}" sits in the panel`).toBeGreaterThan(-1)
      expect(at > last, `group "${group.name}" comes after the earlier groups`).toBe(true)
      last = at
      // The header carries its own count
      expect(head!.textContent).toContain(String(PATTERNS.filter((p) => p.group === group.id).length))
    }
    // Only the first group is open; the other four groups' patterns can't be read on the UI
    expect(m.field(`group-${GROUPS[0]!.id}`)?.getAttribute('aria-expanded')).toBe('true')
    for (const group of GROUPS.slice(1)) {
      expect(m.field(`group-${group.id}`)?.getAttribute('aria-expanded')).toBe('false')
      for (const p of PATTERNS.filter((x) => x.group === group.id)) {
        expect(m.field(`pattern-${p.id}`), `${p.name} in a collapsed group`).toBeNull()
      }
    }
    for (const p of PATTERNS.filter((x) => x.group === GROUPS[0]!.id)) {
      expect(m.text(), p.name).toContain(p.name)
      expect(m.text(), p.name).toContain(p.note)
    }
    m.unmount()
  })

  it('LF-027 Clicking a group header switches which group is open; clicking again collapses it', async () => {
    const m = await open()
    await m.pressIn('[data-test="group-spaceship"]')
    expect(m.field('pattern-glider')?.textContent).toContain('Glider')
    expect(m.field('pattern-lwss')?.textContent).toContain('Lightweight spaceship')
    expect(m.field('pattern-block')).toBeNull()
    expect(m.field('pattern-blinker')).toBeNull()
    await m.pressIn('[data-test="group-spaceship"]')
    for (const p of PATTERNS) expect(m.field(`pattern-${p.id}`), p.name).toBeNull()
    m.unmount()
  })

  it('LF-023 Clicking a pattern swaps in a fresh starting point: only it remains, generation resets, a running sim stops', async () => {
    const m = await open()
    await showGroup(m, 'still')
    await m.pressIn('[data-test="pattern-block"]')
    await m.pressIn('[data-test="play"]')
    await wait(200)
    await showGroup(m, 'spaceship')
    await m.pressIn('[data-test="pattern-glider"]')
    expect(stat(m)).toContain('Gen 0 · Alive 5')
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    expect(m.text()).toContain('Swapped in "Glider" — starting over at generation 0')
    m.unmount()
  })

  it('LF-024 On open a glider sits at generation 0; press play and it travels without shattering', async () => {
    const m = await open()
    expect(stat(m)).toContain('Gen 0 · Alive 5')
    expect(m.field('play')?.getAttribute('aria-pressed')).toBe('false')
    await m.pressIn('[data-test="play"]')
    await wait(500)
    const gen = Number(stat(m).match(/Gen (\d+) /)?.[1] ?? 0)
    expect(gen).toBeGreaterThan(0)
    expect(stat(m)).toContain('Alive 5')
    m.unmount()
  })
})

describe('Life Game speaks Chinese (the SDK language machinery, book lang.md)', () => {
  it('LF-031 switching to 简体中文 turns the bar and the library Chinese', async () => {
    const m = await open()
    await openSettings(m)
    await m.select('Language', 'zh')
    await closeSettings(m)
    expect(m.text()).toContain('经典图案')
    expect(m.text()).toContain('网格 100×100')
    expect(m.field('edge-wrap')?.textContent).toBe('环绕')
    expect(m.field('clear')?.getAttribute('title')).toBe('清空网格')
    // Not one English header is left on screen
    expect(m.text()).not.toContain('Classic patterns')
    expect(document.documentElement.lang).toBe('zh-CN')
    m.unmount()
  })

  it('LF-032 a notice already on screen re-paints in Chinese after the switch', async () => {
    const m = await open()
    await m.pressIn('[data-test="pattern-block"]')
    expect(m.text()).toContain('Swapped in "Block" — starting over at generation 0')
    await openSettings(m)
    await m.select('Language', 'zh')
    await closeSettings(m)
    // The standing notice re-paints — no second click, and the pattern names itself in Chinese
    expect(m.text()).toContain('已换成「方块」——从第 0 代重新开始')
    await m.pressIn('[data-test="clear"]')
    expect(m.text()).toContain('网格已清空。')
    m.unmount()
  })

  it('LF-033 the language choice is remembered by this app alone', async () => {
    const fake = new TestAirship({ id: 'airship-life-game' })
    const m = await mountUi(<LifeApp />, { fake })
    await m.settle()
    await openSettings(m)
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()

    const fake2 = new TestAirship({ id: 'airship-life-game' })
    fake2.settingsStore['lang'] = 'zh'
    const m2 = await mountUi(<LifeApp />, { fake: fake2 })
    await m2.settle()
    expect(m2.text()).toContain('经典图案')
    m2.unmount()
  })
})

describe('The settings view (LF-034 / LF-035 / LF-036)', () => {
  it('LF-034 the settings key opens the view, its lines read in both languages, and Back closes it', async () => {
    const m = await open()
    // The switcher moved: while the view is closed no language line is readable on screen
    expect(m.field('Language')).toBeNull()
    expect(m.text()).not.toContain('App version')
    await openSettings(m)
    expect(m.text()).toContain('Language')
    expect(m.text()).toContain('Theme')
    expect(m.text()).toContain('App version')
    await m.select('Language', 'zh')
    expect(m.text()).toContain('语言')
    expect(m.text()).toContain('主题')
    expect(m.text()).toContain('应用版本')
    await m.pressIn('[data-test="settings-close"]')
    expect(m.field('settings-view')).toBeNull()
    expect(m.text()).not.toContain('应用版本')
    m.unmount()
  })

  it('LF-035 the version line reads this app\'s own package.json version', async () => {
    const m = await open()
    await openSettings(m)
    expect((m.field('app-version')?.textContent ?? '').trim()).toBe(`Version ${appPkg.version}`)
    await m.select('Language', 'zh')
    expect((m.field('app-version')?.textContent ?? '').trim()).toBe(`版本 ${appPkg.version}`)
    m.unmount()
  })

  it('LF-036 choosing Dark goes dark at once and survives relaunch', async () => {
    const fake = new TestAirship({ id: 'airship-life-game' })
    const m = await mountUi(<LifeApp />, { fake })
    await m.settle()
    await openSettings(m)
    const sel = m.field('theme-mode') as HTMLSelectElement
    // The three choices are the SDK's own words, listed in the titlebar's order, in every language
    expect(Array.from(sel.options).map((o) => o.textContent)).toEqual(['Follow system', 'Dark', 'Light'])
    await m.select('Theme', 'light')
    expect(document.documentElement.dataset.theme).toBe('light')
    await m.select('Theme', 'dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(fake.settingsStore['theme']).toEqual({ mode: 'dark' })
    m.unmount()

    const fake2 = new TestAirship({ id: 'airship-life-game' })
    fake2.settingsStore['theme'] = { mode: 'dark' }
    const m2 = await mountUi(<LifeApp />, { fake: fake2 })
    await m2.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
    m2.unmount()
  })
})
