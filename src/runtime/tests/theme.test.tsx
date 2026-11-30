// @vitest-environment jsdom
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TestAirship, mountUi } from '@airship/sdk/testing'
import { Titlebar, useTheme } from '@airship/sdk'
import type { ThemeSnapshot } from '@airship/contract'

/**
 * TH-002 ~ TH-015: each app changes only its own theme mode.
 *
 * The renderer side is verified against the real SDK (Titlebar + useTheme) and TestAirship;
 * the main-process side against the real ipc.ts theme:set / readThemeFor, with a temporary
 * userData cleared per case — "changing one app's mode must not touch another app's file"
 * can only be verified against the real filesystem.
 * Window ownership replaces the ledger with a fixed sender.id → app mapping
 * (theme:set only asks for the owner, it opens no window).
 */

const ROOT = join(__dirname, '.tmp', 'theme-home')
/** The home handed out by the electron stand-in's getPath('home'): each app's data/<id> sits under it */
const AIRSHIP = join(ROOT, '.airship')

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<{ ok: boolean; value?: unknown; error?: string }>>(),
  owners: { 101: 'airship-ffmpeg', 102: 'airship-reader', 103: 'airship-life-game', 104: 'airship-s3' } as Record<number, string>
}))

vi.mock('electron', async () => {
  const { join: p } = await import('node:path')
  const root = p(__dirname, '.tmp', 'theme-home')
  return {
    app: { getPath: () => root, getVersion: () => '0.0.0-test' },
    ipcMain: {
      handle: (channel: string, fn: never) => ipc.handlers.set(channel, fn),
      on: () => undefined
    },
    BrowserWindow: Object.assign(class {}, { fromWebContents: () => null }),
    screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
    dialog: {},
    Notification: class {
      static isSupported(): boolean {
        return false
      }
    },
    shell: { openExternal: async () => undefined }
  }
})

vi.mock('../main/windows', () => ({
  ownerOfContents: (id: number) => ipc.owners[id] ?? null,
  bringAppToFront: () => undefined,
  sendTo: () => undefined
}))

const { registerIpc, readThemeFor } = await import('../main/ipc')
registerIpc()

const prefs = globalThis as unknown as { __prefersDark: boolean }

/** Goes through the real theme:set channel (handle wraps the reply in { ok, value }) */
function setTheme(senderId: number, mode: string, hint?: 'light' | 'dark'): Promise<{ ok: boolean; value?: unknown; error?: string }> {
  const fn = ipc.handlers.get('theme:set')
  if (!fn) throw new Error('theme:set not registered')
  return fn({ sender: { id: senderId } }, mode, hint)
}

function resetDisk(app: string): void {
  // Clear only this app's own copy: settings' in-memory cache cannot be reset per case, so each case occupies one app
  rmSync(join(AIRSHIP, 'data', app), { recursive: true, force: true })
  mkdirSync(join(AIRSHIP, 'data'), { recursive: true })
}

function fileOf(app: string): string {
  return join(AIRSHIP, 'data', app, 'settings.json')
}

/** Records every request the theme key sends to the runtime */
function spyTheme(fake: TestAirship): Array<[string, string | undefined]> {
  const calls: Array<[string, string | undefined]> = []
  const orig = fake.setTheme.bind(fake)
  fake.setTheme = async (mode, hint) => {
    calls.push([mode, hint])
    return orig(mode, hint)
  }
  return calls
}

/** The first key in the title bar's control group is the theme key */
const THEME_BTN = '.titlebar__controls button:first-child'

async function mountTitlebar(theme: ThemeSnapshot): Promise<{ m: Awaited<ReturnType<typeof mountUi>>; fake: TestAirship; calls: Array<[string, string | undefined]> }> {
  const fake = new TestAirship({ id: 'airship-ffmpeg', theme })
  const calls = spyTheme(fake)
  const m = await mountUi(<Titlebar here="用例" />, { fake })
  return { m, fake, calls }
}

/** Puts on display whether useTheme hands out a setter or not */
function Probe({ onResult }: { onResult: (canChange: boolean) => void }): null {
  const t = useTheme()
  onResult(t.setMode !== undefined)
  return null
}

beforeEach(() => {
  prefs.__prefersDark = false
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(ROOT, { recursive: true })
  document.documentElement.dataset.theme = ''
})

describe('Each app changes only its own theme mode', () => {
  it('TH-002 An app can change its own theme without touching the settings surface', async () => {
    // Renderer side: the window gets a setter, a "read-only" answer does not exist
    const seen: boolean[] = []
    const m = await mountUi(<Probe onResult={(c) => seen.push(c)} />, {
      fake: new TestAirship({ id: 'airship-life-game' })
    })
    expect(seen.at(-1)).toBe(true)
    m.unmount()

    // Main-process side: life-game writes no allowlist entry, yet theme:set still lands in its own settings file
    resetDisk('airship-life-game')
    const res = await setTheme(103, 'dark')
    expect(res.ok, res.error).toBe(true)
    expect(res.value).toEqual({ mode: 'dark', resolved: 'dark' })
    const stored = JSON.parse(readFileSync(fileOf('airship-life-game'), 'utf8')) as Record<string, unknown>
    expect(stored['theme']).toEqual({ mode: 'dark' })
  })

  it('TH-004 Light and dark land as directly resolved results', async () => {
    const { m, calls } = await mountTitlebar({ mode: 'dark', resolved: 'dark' })
    // Dark's next mode is light: both mode and resolved are light, no hint needed
    await m.pressIn(THEME_BTN)
    expect(calls).toEqual([['light', undefined]])
    expect(document.documentElement.dataset.theme).toBe('light')
    m.unmount()
  })

  it('TH-012 The theme key on the title bar is an icon cycling three modes', async () => {
    const { m, calls } = await mountTitlebar({ mode: 'system', resolved: 'light' })
    expect(m.container.querySelector('select'), 'the UI must not have a theme dropdown').toBeNull()

    const glyph = (): string => m.container.querySelector(THEME_BTN)!.innerHTML.replace(/\s+/g, '')
    const glyphs = [glyph()]
    for (let i = 0; i < 4; i++) {
      await m.pressIn(THEME_BTN)
      glyphs.push(glyph())
    }
    // follow-system → dark → light → follow-system → dark: never reversing, never skipping
    expect(calls).toEqual([['dark', undefined], ['light', undefined], ['system', 'light'], ['dark', undefined]])
    expect(new Set(glyphs).size, 'the three modes must draw three distinct glyphs').toBe(3)
    // Each shape is its own: half-lit circle / crescent / sun (glyph() strips all whitespace, so the shape strings are compared stripped too)
    expect(glyphs[0]).toContain('a6.26.2001012.4')
    expect(glyphs[1]).toContain('M10.2')
    expect(glyphs[2]).toContain('r="3.1"')
    m.unmount()
  })

  it('TH-013 The pure-icon key states "which mode now, which mode a click moves to"', async () => {
    const { m } = await mountTitlebar({ mode: 'dark', resolved: 'dark' })
    const btn = m.container.querySelector(THEME_BTN)!
    expect(btn.getAttribute('title')).toBe('Theme: Dark (click to switch to Light)')
    expect(btn.getAttribute('aria-label')).toBe('Theme: Dark, click to switch to Light')
    m.unmount()
  })

  it('TH-014 Changing the mode touches only this app; other apps do not follow', async () => {
    resetDisk('airship-ffmpeg')
    resetDisk('airship-reader')
    await setTheme(102, 'system', 'light') // books records its own mode first
    const booksBefore = readThemeFor('airship-reader')
    const booksBytes = readFileSync(fileOf('airship-reader'))

    const res = await setTheme(101, 'light') // vcp switches to light
    expect(res.ok, res.error).toBe(true)
    expect(readThemeFor('airship-ffmpeg')).toEqual({ mode: 'light', resolved: 'light' })
    expect(readThemeFor('airship-reader')).toEqual(booksBefore)
    expect(readFileSync(fileOf('airship-reader')).equals(booksBytes), "books' settings file has not changed by a single byte").toBe(true)

    // No theme-broadcast channel exists: a mode-change request writes only its own settings
    const source = readFileSync(join(__dirname, '..', 'main', 'ipc.ts'), 'utf8')
    expect(source).not.toContain('theme:changed')
  })

  it('TH-015 For 「Follow system」 the actual light/dark is computed by this window and handed to the runtime', async () => {
    prefs.__prefersDark = true
    const { m, calls } = await mountTitlebar({ mode: 'light', resolved: 'light' })
    // Light's next mode is follow-system: the actual light/dark is computed by this window's matchMedia (the system preference is dark here)
    await m.pressIn(THEME_BTN)
    expect(calls).toEqual([['system', 'dark']])
    m.unmount()

    // The main process never guesses the system preference: no matchMedia, no nativeTheme (comments are stripped before scanning; a mention inside one does not count)
    const source = readFileSync(join(__dirname, '..', 'main', 'ipc.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    expect(source).not.toMatch(/matchMedia|nativeTheme/)
  })
})

describe('Every window applies the theme to its own document', () => {
  it('TH-005 After mount the document carries the actually effective light/dark, and follows changes', async () => {
    const { m } = await mountTitlebar({ mode: 'dark', resolved: 'dark' })
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    await m.pressIn(THEME_BTN) // once the effective value switches to light, the same document follows
    expect(document.documentElement.dataset.theme).toBe('light')
    m.unmount()
  })

  it('TH-006 While the bridge has not answered yet, paint by the system preference', async () => {
    prefs.__prefersDark = true
    const fake = new TestAirship({ id: 'airship-ffmpeg' })
    fake.theme = () => new Promise<ThemeSnapshot>(() => undefined)
    const m = await mountUi(<Probe onResult={() => undefined} />, { fake })
    expect(document.documentElement.dataset.theme).toBe('dark')
    m.unmount()
  })
})

describe('The main process does not invent an actual value when reading the theme', () => {
  it('TH-008 With no theme ever recorded, reading gives follow-the-system', async () => {
    resetDisk('airship-dago')
    expect(readThemeFor('airship-dago')).toEqual({ mode: 'system', resolved: 'light' })
  })

  it('TH-009 A recorded mode reads back verbatim', async () => {
    resetDisk('airship-s3')
    expect((await setTheme(104, 'dark')).value).toEqual({ mode: 'dark', resolved: 'dark' })
    expect(readThemeFor('airship-s3')).toEqual({ mode: 'dark', resolved: 'dark' })

    // A system mode falls back to the mode that actually took effect last time
    expect((await setTheme(104, 'system', 'dark')).value).toEqual({ mode: 'system', resolved: 'dark' })
    expect(readThemeFor('airship-s3')).toEqual({ mode: 'system', resolved: 'dark' })

    // Exactly those two keys land on disk, in the app's own file
    const stored = JSON.parse(readFileSync(fileOf('airship-s3'), 'utf8')) as Record<string, unknown>
    expect(Object.keys(stored).sort()).toEqual(['lastResolved', 'theme'])
  })
})