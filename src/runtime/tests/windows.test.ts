import { describe, expect, it, vi } from 'vitest'

/**
 * SH-007 / SH-010 / SH-033: the one-app-one-window rules.
 *
 * The ledger (who has a live window, how ownership is released) is extracted pure logic,
 * verified directly against it here; window size and placement are verified against the real
 * openAppWindow, see appWindowCreate.test.ts.
 */

vi.mock('electron', async () => {
  const { join: p } = await import('node:path')
  const root = p(__dirname, '.tmp', 'shell-userData')
  const { rmSync: rm, mkdirSync: mk } = await import('node:fs')
  rm(root, { recursive: true, force: true })
  mk(root, { recursive: true })
  return {
    app: { getPath: () => root, getVersion: () => '0.0.0-test' },
    BrowserWindow: class {},
    ipcMain: { handle: () => undefined, on: () => undefined },
    dialog: {},
    shell: {},
    Notification: class {}
  }
})

const { WindowLedger, appUserModelIdFor } = await import('../main/services/windowLedger')
const { ownerOfContents } = await import('../main/windows')

describe('Window ledger: one app has exactly one window', () => {
  it('SH-033 Pointing at the same app again decides "focus the existing", not "open another"', () => {
    const ledger = new WindowLedger()
    expect(ledger.decision('airship-ffmpeg')).toBe('create')

    ledger.open('airship-ffmpeg', 11)
    ledger.open('airship-s3', 12)
    expect(ledger.decision('airship-ffmpeg')).toBe('focus')
    expect(ledger.openAppIds()).toEqual(['airship-ffmpeg', 'airship-s3'])

    // Whether other windows close does not affect this decision
    ledger.close(12)
    expect(ledger.decision('airship-ffmpeg')).toBe('focus')

    ledger.close(11)
    expect(ledger.decision('airship-ffmpeg')).toBe('create')
    expect(ledger.openAppIds()).toEqual([])
  })

  it('SH-007 Closing a window releases its ownership; an app never opened is decided as openable', () => {
    const ledger = new WindowLedger()
    ledger.open('airship-ffmpeg', 21)
    expect(ledger.ownerOf(21)).toBe('airship-ffmpeg')
    expect(ledger.close(21)).toBe('airship-ffmpeg')
    expect(ledger.ownerOf(21)).toBeNull()
    expect(ledger.live('airship-ffmpeg')).toBe(false)
    expect(ledger.decision('airship-ffmpeg')).toBe('create')
  })

  it('SH-007b The main process cannot look up the owner of a destroyed window', () => {
    // Real-window path: windows.ts ownerOfContents goes through the ledger, and any id never registered is unrecognizable
    expect(ownerOfContents(999_999)).toBeNull()
  })

  it('SH-010 Taskbar identity is one per app, each suffixed with the app id', () => {
    expect(appUserModelIdFor('airship-ffmpeg')).toBe('dev.xyzwp.airship.airship-ffmpeg')
    expect(appUserModelIdFor('airship-s3')).toBe('dev.xyzwp.airship.airship-s3')
    expect(appUserModelIdFor('airship-ffmpeg')).not.toBe(appUserModelIdFor('airship-s3'))
    // The runtime itself has no window: no suffix-less special identity exists, every owner gets the suffix
    expect(appUserModelIdFor('runtime')).toBe('dev.xyzwp.airship.runtime')
  })

})
