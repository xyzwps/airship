// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { countOf, listEmpty, listRunning, logsNotFound, makeFake, mountWsld, unmountAll } from './support'
import { version as appVersion } from '../package.json'
import type { Mount } from '@airship/sdk/testing'

/**
 * CL-030 ~ CL-037: the en/zh switch and the settings view (lang.ts + the SDK language machinery).
 *
 * The language switch lives in this app's settings view, opened from the right end of the title
 * bar's tab band; every wsld-authored sentence repaints with it, while wslc's own raw words stand
 * untouched on screen. jsdom reports an English system locale, so the default paint stays exactly
 * what the other books' cases pin.
 */

async function mountList(stdout: string, extra: { code?: number; stderr?: string } = {}): Promise<[Mount, ReturnType<typeof makeFake>]> {
  const fake = makeFake({
    run: (args) => (args[0] === 'list' ? { code: extra.code ?? 0, stdout, stderr: extra.stderr ?? '' } : {})
  })
  const m = await mountWsld(fake)
  await m.settle()
  return [m, fake]
}

/** Open the settings view, do the picks inside it, then go back to the page */
async function inSettings(m: Mount, pick: (m: Mount) => Promise<void>): Promise<void> {
  await m.press('Settings')
  await pick(m)
  // the back button's label follows the language, its data-test handle does not
  await m.pressIn('[data-test="settings-back"]')
}

afterEach(() => {
  unmountAll()
})

describe('WSLD speaks Chinese (CL-030 ~ CL-033)', () => {
  it('CL-030 switching to Chinese turns the main interface Chinese', async () => {
    const [m] = await mountList(listEmpty())
    await inSettings(m, async (mm) => mm.select('Language', 'zh'))
    expect(m.text()).toContain('这台机器上还没有容器')
    expect(m.text()).toContain('0 个容器 · 0 个运行中')
    expect(m.text()).toContain('上次刷新')
    expect(m.has('镜像')).toBe(true)
    // The third tab names the command, so it reads the same under either language
    expect(m.has('wslc run')).toBe(true)
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('CL-031 a sentence already on screen re-paints after the switch', async () => {
    const [m, fake] = await mountList(listRunning())
    await m.type('Search name / image / ID', '根本没有这个')
    expect(m.text()).toContain('No matching containers')
    const before = countOf(fake, 'list -a')
    await inSettings(m, async (mm) => mm.select('Language', 'zh'))
    expect(m.text()).toContain('没有匹配的容器')
    expect(countOf(fake, 'list -a')).toBe(before)
  })

  it('CL-032 wslc raw words survive the switch; wsld-written error sentences translate', async () => {
    const [m] = await mountList('', { code: 1, stderr: logsNotFound() })
    const bar = () => m.container.querySelector('.wsld__bar--error')?.textContent ?? ''
    expect(bar()).toContain("找不到容器 'nosuchcontainer'。")
    expect(bar()).toContain('错误代码： WSLC_E_CONTAINER_NOT_FOUND')
    await inSettings(m, async (mm) => mm.select('Language', 'zh'))
    expect(bar()).toContain("找不到容器 'nosuchcontainer'。")
    expect(bar()).toContain('错误代码： WSLC_E_CONTAINER_NOT_FOUND')
    expect(bar()).not.toContain('如果此错误是意外错误')

    const [quiet] = await mountList('', { code: 1, stderr: '' })
    expect(quiet.text()).toContain('wslc command failed.')
    await quiet.press('Settings')
    await quiet.select('Language', 'zh')
    expect(quiet.text()).toContain('wslc 命令执行失败。')
  })

  it('CL-033 the language choice is remembered', async () => {
    const [m, fake] = await mountList(listEmpty())
    await inSettings(m, async (mm) => mm.select('Language', 'zh'))
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()

    const [fresh] = await mountList(listEmpty())
    expect(fresh.text()).toContain('No containers on this machine yet')

    const fake2 = makeFake({ run: () => ({ stdout: listEmpty() }) })
    fake2.settingsStore['lang'] = 'zh'
    const m2 = await mountWsld(fake2)
    await m2.settle()
    expect(m2.text()).toContain('这台机器上还没有容器')
    expect(m2.has('容器')).toBe(true)
  })
})

describe('WSLD settings view (CL-034 ~ CL-037)', () => {
  it('CL-034 the settings button opens a view with language, theme and version lines', async () => {
    const [m] = await mountList(listEmpty())
    // the band that carries the tabs and the settings entry lives in the title bar
    expect(m.container.querySelector('.titlebar__slot [role="tablist"]')).not.toBeNull()
    expect(m.container.querySelector('.titlebar__slot .wsld__nav-settings')).not.toBeNull()
    expect(m.field('Settings')).not.toBeNull()
    await m.press('Settings')
    expect(m.has('Language')).toBe(true)
    expect(m.has('Theme')).toBe(true)
    expect(m.has(`Version ${appVersion}`)).toBe(true)
    expect(m.has('Back')).toBe(true)
    // The back button returns to the page with its state kept
    await m.pressIn('[data-test="settings-back"]')
    expect(m.has('Containers')).toBe(true)
    expect(m.container.querySelector('.wsld__settings')).toBeNull()

    const [zh] = await mountList(listEmpty())
    await zh.press('Settings')
    await zh.select('Language', 'zh')
    expect(zh.has('语言')).toBe(true)
    expect(zh.has('主题')).toBe(true)
    expect(zh.has(`版本 ${appVersion}`)).toBe(true)
    expect(zh.has('返回')).toBe(true)
  })

  it('CL-035 the version line reads the version of this app package.json', async () => {
    const [m] = await mountList(listEmpty())
    await m.press('Settings')
    expect(m.text()).toContain(`Version ${appVersion}`)
    await m.select('Language', 'zh')
    expect(m.text()).toContain(`版本 ${appVersion}`)
  })

  it('CL-036 choosing Dark keeps the window dark across relaunch', async () => {
    const [m, fake] = await mountList(listEmpty())
    await m.press('Settings')
    // The stand-in machine rests on dark, so light first: picking Dark must actually move the document
    await m.select('Theme', 'light')
    expect(document.documentElement.dataset.theme).toBe('light')
    await m.select('Theme', 'dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(fake.settingsStore['theme']).toEqual({ mode: 'dark' })
    m.unmount()

    const fake2 = makeFake({ run: () => ({ stdout: listEmpty() }) })
    fake2.settingsStore['theme'] = { mode: 'dark' }
    delete document.documentElement.dataset.theme
    const m2 = await mountWsld(fake2)
    await m2.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('CL-037 the tabs work from the settings view too', async () => {
    const [m] = await mountList(listEmpty())
    await m.press('Settings')
    expect(m.has('Language')).toBe(true)

    // The already-open tab leaves the view as well — no "Back" step is required first
    await m.press('Containers')
    expect(m.container.querySelector('.wsld__settings')).toBeNull()
    expect(m.text()).toContain('No containers on this machine yet')

    // Clicking the entry again closes the view back to the page that was open
    await m.press('Settings')
    expect(m.has('Language')).toBe(true)
    await m.press('Settings')
    expect(m.container.querySelector('.wsld__settings')).toBeNull()
    expect(m.text()).toContain('No containers on this machine yet')

    // A different tab jumps straight from the view to that page
    await m.press('Settings')
    await m.press('Images')
    expect(m.container.querySelector('.wsld__settings')).toBeNull()
    expect(m.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('Images')
    expect(m.field('Search repo / tag / ID')).not.toBeNull()
  })
})
