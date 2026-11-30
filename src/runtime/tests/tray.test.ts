import { describe, expect, it, vi } from 'vitest'

/**
 * TR-001 ~ TR-008: the tray has exactly one icon, yet several apps may all want it.
 *
 * Tray / Menu / nativeImage are swapped for bookkeeping stand-ins, and `sendTo` for a log table —
 * "clicking the tray delivers only to the holder's window" counts as verified only when the
 * delivery targets are visible.
 */

interface TrayInstance {
  tooltips: string[]
  images: unknown[]
  menus: Array<Array<{ label?: string; enabled?: boolean; type?: string }>>
  handlers: Record<string, () => void>
  destroyed: boolean
}

const made: TrayInstance[] = []

vi.mock('electron', () => ({
  Tray: class {
    self: TrayInstance
    constructor(icon: unknown) {
      this.self = { tooltips: [], images: [icon], menus: [], handlers: {}, destroyed: false }
      made.push(this.self)
    }
    on(event: string, fn: () => void): void {
      this.self!.handlers[event] = fn
    }
    setImage(img: unknown): void {
      this.self!.images.push(img)
    }
    setToolTip(t: string): void {
      this.self!.tooltips.push(t)
    }
    setContextMenu(menu: { items: unknown[] }): void {
      this.self!.menus.push(menu.items as TrayInstance['menus'][number])
    }
    destroy(): void {
      this.self!.destroyed = true
    }
  },
  Menu: { buildFromTemplate: (items: unknown) => ({ items }) },
  nativeImage: {
    // The app-drawn badged icon: non-empty; the runtime default one: empty (simulating a machine without assets/tray.png)
    createFromDataURL: (url: string) => ({ isEmpty: () => url.length === 0, url }),
    createFromPath: () => ({ isEmpty: () => true }),
    createEmpty: () => ({ isEmpty: () => true })
  }
}))

const sent: Array<{ owner: string; event: unknown }> = []

vi.mock('../main/windows', () => ({
  sendTo: (owner: string, event: unknown) => sent.push({ owner, event })
}))

const { trayService } = await import('../main/services/tray')

function last(): TrayInstance {
  return made[made.length - 1]!
}

describe('One tray icon, one holder', () => {
  it('TR-001 Whoever sets it holds it, tooltip text as given', () => {
    trayService.set('airship-dago', { tooltip: 'Dago · 2 checked off today, 5 total' }, () => undefined)
    expect(trayService.owner).toBe('airship-dago')
    expect(trayService.active).toBe(true)
    expect(last().tooltips.at(-1)).toBe('Dago · 2 checked off today, 5 total')
    trayService.clear('airship-dago')
  })

  it('TR-002 Only the holder can clear the tray; a call from anyone else is a no-op', () => {
    trayService.set('airship-dago', { tooltip: 'Dago' }, () => undefined)

    trayService.clear('airship-ffmpeg')
    expect(trayService.owner).toBe('airship-dago')
    expect(trayService.active).toBe(true)

    trayService.clear('airship-dago')
    expect(trayService.owner).toBeNull()
    expect(trayService.active).toBe(false)
  })

  it('TR-003 On shutdown everything is cleared, owner or not', () => {
    trayService.set('airship-dago', { tooltip: 'Dago' }, () => undefined)
    trayService.clearForShutdown()
    expect(trayService.owner).toBeNull()
    expect(trayService.active).toBe(false)
    expect(last().destroyed).toBe(true)
  })

  it('TR-004 Overlong tooltip text is truncated to 120 characters', () => {
    const long = '今'.repeat(200)
    trayService.set('airship-dago', { tooltip: long }, () => undefined)
    expect(last().tooltips.at(-1)).toBe('今'.repeat(120))
    expect(last().menus.at(-1)![0]!.label).toBe('今'.repeat(60))
    trayService.clearForShutdown()
  })

  it('TR-005 The app-drawn badged icon is used as-is; if it cannot draw one, the runtime default is used', () => {
    trayService.set('airship-dago', { tooltip: 'Dago · 2/5' }, () => undefined)
    // The default icon is empty on this machine (the stand-in's createFromPath returns an empty image)
    expect((last().images[0] as unknown as { isEmpty: () => boolean }).isEmpty()).toBe(true)

    trayService.set('airship-dago', { tooltip: 'Dago · 2/5', iconDataUrl: 'data:image/png;base64,AAAA' }, () => undefined)
    expect(last().images.at(-1)).toMatchObject({ url: 'data:image/png;base64,AAAA' })

    // Only badge text given: no error, the icon keeps the previous one
    trayService.set('airship-dago', { tooltip: 'Dago · 2/5', badge: '2/5' }, () => undefined)
    expect(last().tooltips.at(-1)).toBe('Dago · 2/5')
    trayService.clearForShutdown()
  })

  it('TR-006 The context menu has two clickable items', () => {
    trayService.set('airship-dago', { tooltip: 'Dago · 2 checked off today' }, () => undefined)
    const items = last().menus.at(-1)!
    expect(items.map((i) => i.label)).toEqual(['Dago · 2 checked off today', undefined, 'Open app', 'Quit'])
    expect(items[0]!.enabled).toBe(false)
    expect(items[2]!.label).toBe('Open app')
    expect(items[3]!.label).toBe('Quit')
    trayService.clearForShutdown()
  })

  it('TR-007 Clicking the tray → the event goes only to the holder\'s window; TR-008 by default the holder\'s own window is brought to front, and an app can opt out', () => {
    const brought: number[] = []
    const front = (): void => {
      brought.push(1)
    }

    trayService.set('airship-dago', { tooltip: 'Dago' }, front)
    sent.length = 0
    last().handlers['click']!()
    expect(sent).toEqual([{ owner: 'airship-dago', event: { kind: 'tray:click' } }])
    expect(brought.length).toBe(1)

    // The app says: do not bring my own window forward
    trayService.set('airship-dago', { tooltip: 'Dago', focusOnClick: false }, front)
    sent.length = 0
    last().handlers['click']!()
    expect(brought.length).toBe(1)
    expect(sent.map((s) => s.owner)).toEqual(['airship-dago'])

    // With no tray ever set, clicking does nothing
    trayService.clearForShutdown()
    const before = sent.length
    const orphan = made[made.length - 2]
    if (orphan?.handlers['click']) orphan.handlers['click']()
    expect(sent.length).toBe(before)
  })
})
