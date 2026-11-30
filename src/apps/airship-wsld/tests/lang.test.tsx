// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { countOf, listEmpty, listRunning, logsNotFound, makeFake, mountWsld, unmountAll } from './support'
import type { Mount } from '@airship/sdk/testing'

/**
 * CL-030 ~ CL-033: the en/zh switch (lang.ts + the SDK language machinery, book lang.md).
 *
 * The switch is one LangSelect in the tab strip; every wsld-authored sentence repaints with it,
 * while wslc's own raw words stand untouched on screen. jsdom reports an English system locale,
 * so the default paint stays exactly what the other books' cases pin.
 */

async function mountList(stdout: string, extra: { code?: number; stderr?: string } = {}): Promise<[Mount, ReturnType<typeof makeFake>]> {
  const fake = makeFake({
    run: (args) => (args[0] === 'list' ? { code: extra.code ?? 0, stdout, stderr: extra.stderr ?? '' } : {})
  })
  const m = await mountWsld(fake)
  await m.settle()
  return [m, fake]
}

afterEach(() => {
  unmountAll()
})

describe('WSLD speaks Chinese (CL-030 ~ CL-033)', () => {
  it('CL-030 switching to Chinese turns the main interface Chinese', async () => {
    const [m] = await mountList(listEmpty())
    await m.select('Language', 'zh')
    expect(m.text()).toContain('这台机器上还没有容器')
    expect(m.text()).toContain('0 个容器 · 0 个运行中')
    expect(m.text()).toContain('上次刷新')
    expect(m.has('镜像')).toBe(true)
    expect(m.has('编排')).toBe(true)
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('CL-031 a sentence already on screen re-paints after the switch', async () => {
    const [m, fake] = await mountList(listRunning())
    await m.type('Search name / image / ID', '根本没有这个')
    expect(m.text()).toContain('No matching containers')
    const before = countOf(fake, 'list -a')
    await m.select('Language', 'zh')
    expect(m.text()).toContain('没有匹配的容器')
    expect(countOf(fake, 'list -a')).toBe(before)
  })

  it('CL-032 wslc raw words survive the switch; wsld-written error sentences translate', async () => {
    const [m] = await mountList('', { code: 1, stderr: logsNotFound() })
    const bar = () => m.container.querySelector('.wsld__bar--error')?.textContent ?? ''
    expect(bar()).toContain("找不到容器 'nosuchcontainer'。")
    expect(bar()).toContain('错误代码： WSLC_E_CONTAINER_NOT_FOUND')
    await m.select('Language', 'zh')
    expect(bar()).toContain("找不到容器 'nosuchcontainer'。")
    expect(bar()).toContain('错误代码： WSLC_E_CONTAINER_NOT_FOUND')
    expect(bar()).not.toContain('如果此错误是意外错误')

    const [quiet] = await mountList('', { code: 1, stderr: '' })
    expect(quiet.text()).toContain('wslc command failed.')
    await quiet.select('Language', 'zh')
    expect(quiet.text()).toContain('wslc 命令执行失败。')
  })

  it('CL-033 the language choice is remembered', async () => {
    const [m, fake] = await mountList(listEmpty())
    await m.select('Language', 'zh')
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
