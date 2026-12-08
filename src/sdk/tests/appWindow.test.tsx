// @vitest-environment jsdom
import { lazy, useEffect, useState, type ComponentType, type JSX } from 'react'
import { describe, expect, it } from 'vitest'
import { AirshipRoot, TitlebarSlot, WindowControls } from '@airship/sdk'
import { TestAirship } from '@airship/sdk/testing'
import { mountUi } from '@airship/sdk/testing'
import type { AppApi, AppMeta } from '@airship/contract'

/**
 * SH-011 / SH-012 / SH-013 / SH-019 / SH-036 / SH-037: the three things the host adds inside an app window.
 *
 * The implementation lives in `src/sdk/ui/host.tsx` (a package owns its document; runtime injects no
 * DOM into an app window), so the suite lives here too. The contract numbers are unchanged - what the
 * user sees is still those three: the title bar reads only the app name, spacing follows the manifest,
 * and there is a placeholder while the UI is on its way.
 *
 * What gets mounted is the **real host plus a fake app**: mounting an actual app would drag in that
 * app's whole spec (vcp pulls in the entire ffmpeg probing set), which belongs to `airship-ffmpeg.md`.
 *
 * The quoted Chinese literals below are fixture data (app names, body copy, a real book
 * title), not UI copy: every spec-pinned user-visible sentence in this suite reads English.
 */

const ICON = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='

function meta(name: string, over: Partial<AppMeta> = {}): AppMeta {
  return { name, description: '测试用', ...over } as AppMeta
}

/** The host builds its own api from `window.airship`, so all this needs is the stand-in attached; the id comes from the explicit host argument (a suite has no build-time injection) */
function mountSdkHost(id: string, manifest: AppMeta, component: ComponentType<{ api: AppApi }>, icon: string | undefined = ICON, customTitlebar = false) {
  const fake = new TestAirship({ id })
  return mountUi(<AirshipRoot id={id} meta={manifest} component={component} icon={icon} customTitlebar={customTitlebar} />, { fake })
}

describe('the host adds only three things inside an app window', () => {
  it('SH-011 the title bar reads only the app name, and each of the three keys has an accessible name', async () => {
    const m = await mountSdkHost('airship-ffmpeg', meta('airship-ffmpeg'), () => <div className="app-body">编排台正文</div>)
    const visible = m.text()
    expect(visible).toContain('airship-ffmpeg')
    // this window is that app, it does not need to introduce itself a second time
    const brand = m.container.querySelector('.titlebar__brand > span')
    expect(brand?.textContent, 'an app title bar must not carry the fallback airship prefix').toBe('airship-ffmpeg')
    expect(visible).not.toContain('/')
    expect(m.container.querySelector('.titlebar__app-glyph')).not.toBeNull()

    for (const name of ['Minimize', 'Maximize', 'Close']) {
      expect(m.container.querySelector(`[aria-label="${name}"]`), `the title bar is missing the ${name} key`).not.toBeNull()
    }
    m.unmount()
  })

  it('SH-012 the manifest decides whether there is padding', async () => {
    const flush = await mountSdkHost('plain', meta('素面应用', { flush: true }), () => (
      <div className="app-body">素面正文</div>
    ))
    expect(flush.container.querySelector('.app-window__body--flush'), 'a flush package must not have inner padding').not.toBeNull()
    expect(flush.text()).toContain('素面正文')
    flush.unmount()

    const padded = await mountSdkHost('roomy', meta('要留白的应用'), () => (
      <div className="app-body">留白正文</div>
    ))
    expect(padded.container.querySelector('.app-window__body')).not.toBeNull()
    expect(padded.container.querySelector('.app-window__body--flush')).toBeNull()
    expect(padded.text()).toContain('留白正文')
    padded.unmount()
  })

  it('SH-013 while the app UI is on its way the placeholder is readable, not a blank page', async () => {
    // the package splits one more lazy layer inside itself: that is when the host's Suspense matters
    const pending = new Promise<{ default: ComponentType<{ api: AppApi }> }>(() => undefined)
    const Slow = lazy(() => pending)
    const m = await mountSdkHost('slow', meta('慢热应用'), Slow)
    expect(m.container.querySelector('.spinner'), 'a spinner belongs to the loading state').not.toBeNull()
    expect(m.text()).not.toContain('慢热正文')
    m.unmount()
  })

  it('SH-019 the title handed over by the app lands in the middle of the title bar, and withdrawing it empties that slot', async () => {
    let handed: AppApi | null = null
    const Titled: ComponentType<{ api: AppApi }> = ({ api }) => {
      useEffect(() => {
        handed = api
        void api.window.setTitle('第一推动·畅销经典')
      }, [api])
      return null
    }
    const m = await mountSdkHost('titled', meta('带标题的应用'), Titled)
    await m.settle()
    const center = m.container.querySelector('.titlebar__center')
    expect(center, 'the title bar should have a middle slot').not.toBeNull()
    expect(center!.textContent).toBe('第一推动·畅销经典')
    // the taskbar side is the main process composing "app name · book title"; here only the render-side middle is checked
    expect(m.fake!.windowTitles.at(-1)).toBe('第一推动·畅销经典')

    await handed!.window.setTitle(null)
    await m.settle()
    expect(m.container.querySelector('.titlebar__center')!.textContent).toBe('')
    m.unmount()
  })

  it('SH-036 controls injected through the title-bar slot read there and keep the app state lane, while the setTitle middle stays its own', async () => {
    const Slotted: ComponentType<{ api: AppApi }> = ({ api }) => {
      const [count, setCount] = useState(0)
      useEffect(() => {
        void api.window.setTitle('文本道仍在')
      }, [api])
      return (
        <div className="app-body">
          <TitlebarSlot>
            <button type="button" aria-label="Slot control" onClick={() => setCount((n) => n + 1)}>
              槽内按钮
            </button>
          </TitlebarSlot>
          <span>已点 {count} 次</span>
        </div>
      )
    }
    const m = await mountSdkHost('slotted', meta('带槽的应用'), Slotted)
    await m.settle()
    const slot = m.container.querySelector('.titlebar__slot')
    expect(slot, 'the title bar should carry the injection band').not.toBeNull()
    expect(slot!.querySelector('[aria-label="Slot control"]')).not.toBeNull()

    // the injected control is interactive and its state still lives in the app component
    await m.press('槽内按钮')
    await m.settle()
    expect(m.text()).toContain('已点 1 次')

    // both lanes coexist: the setTitle middle is not displaced by the slot
    expect(m.container.querySelector('.titlebar__center')!.textContent).toBe('文本道仍在')
    m.unmount()

    // an app that uses no slot leaves the band holding nothing (SH-011 unchanged)
    const plain = await mountSdkHost('plain', meta('不用槽的应用'), () => null)
    expect(plain.container.querySelector('.titlebar__slot')!.childElementCount).toBe(0)
    plain.unmount()
  })

  it('SH-037 an app that takes the title bar over gets no host bar, and its own window keys still reach the runtime', async () => {
    const OwnBar: ComponentType<{ api: AppApi }> = () => (
      <div className="app-body">
        <header className="own-bar">
          <span>自绘顶栏的应用</span>
          <div className="own-bar__controls">
            <WindowControls />
          </div>
        </header>
        <span>自绘正文</span>
      </div>
    )
    const m = await mountSdkHost('ownbar', meta('自绘顶栏的应用'), OwnBar, ICON, true)
    await m.settle()
    // the whole strip belongs to the app: no host bar, and with it no brand, slot band or middle lane
    expect(m.container.querySelector('.titlebar'), 'a self-drawn bar means no host title bar').toBeNull()
    expect(m.container.querySelector('.titlebar__slot')).toBeNull()
    expect(m.text()).toContain('自绘正文')

    // the three window keys are the host's own, so the takeover keeps their accessible names and calls
    for (const name of ['Minimize', 'Maximize', 'Close']) {
      expect(m.container.querySelector(`[aria-label="${name}"]`), `the self-drawn bar is missing the ${name} key`).not.toBeNull()
    }
    // these keys are pure icons: the harness presses them by the name a screen reader reads
    await m.pressIn('[aria-label="Minimize"]')
    await m.pressIn('[aria-label="Close"]')
    await m.settle()
    expect(m.fake!.windowCalls).toContain('minimize')
    expect(m.fake!.windowCalls).toContain('close')
    m.unmount()
  })

  it('SH-011b the app name is still readable when the package gives no icon', async () => {
    const m = await mountSdkHost('nograph', meta('没给图标的包'), () => null, undefined)
    expect(m.text()).toContain('没给图标的包')
    expect(m.container.querySelector('.titlebar__brand')).not.toBeNull()
    m.unmount()
  })
})
