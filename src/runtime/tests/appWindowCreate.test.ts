import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION, WINDOWS_ICON_NAME, notRegistered } from '@airship/contract'

/**
 * SH-015 / SH-016 / SH-018: window size and placement; the security parameters
 * at the moment a window is built (webSecurity is never waived);
 * SH-010 / SH-034 / SH-035: the taskbar button's identity, icon and relaunch action.
 *
 * This runs the **real openAppWindow**, with only BrowserWindow swapped for a
 * bookkeeping double — the judgment is "the constructor options handed in" and
 * "the identity given to the shell": width/height from the manifest, no
 * coordinates, and closing then reopening leaves no window record; the identity
 * carries the id suffix, the icon is the on-disk one, every command segment quoted.
 *
 * The double only implements methods that exist on the real API surface (that is
 * exactly how TD-001's false green happened): BrowserWindow has **no**
 * `setAppUserModelId`; the taskbar identity goes through `setAppDetails`.
 */

interface TestOptions {
  width?: number
  height?: number
  x?: number
  y?: number
  show?: boolean
  icon?: string
  webPreferences?: { webSecurity?: boolean }
}

/** Same shape as Electron's AppDetailsOptions (win32 only; relaunchCommand and display name must be a pair) */
interface FakeAppDetails {
  appId: string
  appIconPath?: string
  relaunchCommand?: string
  relaunchDisplayName?: string
}

let nextContentsId = 1

/** Fake electron home directory: airship's home is `.airship` under it; on-disk icons and logs live there */
const FAKE_HOME = join(__dirname, '.tmp', 'create-home')
const FAKE_AIRSHIP = join(FAKE_HOME, '.airship')

class FakeBrowserWindow {
  static created: FakeBrowserWindow[] = []
  options: TestOptions
  appDetails: FakeAppDetails | null = null
  bounds = { width: 1100, height: 740, x: 0, y: 0 }
  handlers: Record<string, Array<() => void>> = {}
  destroyed = false
  minimized = false
  maximized = false
  webContents = {
    id: nextContentsId++,
    send: (): void => undefined,
    on: (): void => undefined,
    setWindowOpenHandler: (): void => undefined,
    getOSProcessId: (): number => 1234
  }

  constructor(options: TestOptions) {
    this.options = options
    FakeBrowserWindow.created.push(this)
  }

  setTitle(): void {}
  show(): void {}
  focus(): void {}
  restore(): void {
    this.minimized = false
  }
  isMinimized(): boolean {
    return this.minimized
  }
  isMaximized(): boolean {
    return this.maximized
  }
  maximize(): void {
    this.maximized = true
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
  getBounds(): typeof this.bounds {
    return this.bounds
  }
  loadFile(): void {}
  loadURL(): void {}
  setAppDetails(details: FakeAppDetails): void {
    this.appDetails = details
  }
  once(event: string, fn: () => void): void {
    ;(this.handlers[event] ??= []).push(fn)
  }
  on(event: string, fn: () => void): void {
    ;(this.handlers[event] ??= []).push(fn)
  }
  /** The user clicks close: follow Electron's event order */
  close(): void {
    for (const fn of this.handlers['close'] ?? []) fn()
    this.destroyed = true
    for (const fn of this.handlers['closed'] ?? []) fn()
  }
}

vi.mock('electron', async () => {
  const { join: p } = await import('node:path')
  const { rmSync: rm, mkdirSync: mk } = await import('node:fs')
  const root = FAKE_HOME
  rm(root, { recursive: true, force: true })
  mk(root, { recursive: true })
  return {
    app: { getPath: () => root, getVersion: () => '0.0.0-test' },
    BrowserWindow: Object.assign(FakeBrowserWindow, { fromWebContents: () => null }),
    ipcMain: { handle: () => undefined, on: () => undefined },
    dialog: {},
    shell: {},
    Notification: class {}
  }
})

const { openAppWindow } = await import('../main/windows')
const { settings } = await import('../main/services/settings')
const { metaOf } = await import('../main/services/appRegistry')
const { readArchiveEntry } = await import('../main/services/packageArchive')
const { relaunchCommandFor, runtimeDirFromArgv } = await import('../main/services/taskbarIdentity')
const { installRawPackage, packageFixtureRoot } = await import('./helpers/packages')
const { registerPackageAt } = await import('../main/services/packageRegistry')

/** Close the windows left by the previous case first: the ledger is module-level, and without closing we would hit "focus existing" instead of a fresh build */
function resetWindows(): void {
  for (const w of FakeBrowserWindow.created) if (!w.destroyed) w.close()
  FakeBrowserWindow.created.length = 0
}

function lastWindow(): FakeBrowserWindow {
  return FakeBrowserWindow.created[FakeBrowserWindow.created.length - 1]!
}

describe('Window size comes from the manifest; position and size are never remembered', () => {
  it('SH-015 an app whose manifest states a size opens at exactly that size', () => {
    resetWindows()
    // dago's manifest states defaultWidth: 600 / defaultHeight: 800
    openAppWindow('airship-dago')
    expect(lastWindow().options).toMatchObject({ width: 600, height: 800 })

    // vcp states nothing; both dimensions follow the runtime default
    openAppWindow('airship-ffmpeg')
    expect(lastWindow().options).toMatchObject({ width: 1100, height: 740 })
  })

  it('SH-016 a hand-resized width does not carry into the next launch', () => {
    resetWindows()
    openAppWindow('airship-dago')
    const first = lastWindow()
    // The user drags it to 1125×743, then closes
    first.bounds = { width: 1125, height: 743, x: 120, y: 90 }
    first.close()

    openAppWindow('airship-dago')
    expect(lastWindow().options).toMatchObject({ width: 600, height: 800 })
  })

  it('SH-018 close and reopen: the system places it anew, and no window record exists in the runtime', () => {
    resetWindows()
    openAppWindow('airship-dago')
    const win = lastWindow()
    // No coordinates at creation: placement is the system's
    expect(win.options.x).toBeUndefined()
    expect(win.options.y).toBeUndefined()

    win.bounds = { width: 600, height: 800, x: 1780, y: 940 }
    win.close()

    // After closing: not one window-state key in the app's own settings, and the runtime has no settings file of its own either
    const keys = Object.keys(settings.dump('airship-dago')).filter((k) => /Window|appWindow|launcherWindow/.test(k))
    expect(keys, `window-state keys appeared in settings: ${keys.join(', ')}`).toEqual([])

    // Reopening still carries no coordinates
    openAppWindow('airship-dago')
    expect(lastWindow().options.x).toBeUndefined()
    expect(lastWindow().options.y).toBeUndefined()
  })
})

/**
 * Every app window shares one tightened set of webPreferences (the old BR-011
 * waiver has retired; see the note at the end of bridge.md).
 *
 * What is pinned here is the security parameters handed in at window creation:
 * apps that talk to external services hand requests to their own backend
 * process, so no window needs a same-origin waiver — the very concept of a
 * waiver should no longer exist.
 */
describe('the same-origin policy is never waived for any window', () => {
  it('every app window built carries default-tightened webSecurity', () => {
    resetWindows()
    openAppWindow('airship-s3')
    openAppWindow('airship-dago')
    for (const win of FakeBrowserWindow.created) {
      expect(win.options.webPreferences?.webSecurity, 'no window should turn off the same-origin policy').not.toBe(false)
    }
  })
})

describe('forcing open an unregistered app', () => {
  it('SH-014 reads the one sentence owned by the main process, opens no window and shows no Electron internal wording', () => {
    resetWindows()
    let message = ''
    try {
      openAppWindow('ghost')
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
    }
    // The single source of the wording is the contract layer: the main process throws exactly that sentence, the renderer has no second copy
    expect(message).toBe(notRegistered('ghost'))
    expect(message).not.toMatch(/ERR_|Failed to load|Cannot find module/)
    expect(FakeBrowserWindow.created, 'not one window may be built for an unregistered app').toHaveLength(0)

    // The renderer side (SDK) composes no copy of its own: this wording may only live in the contract layer and the main process
    const sdkDir = join(__dirname, '..', '..', 'sdk')
    const hits: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'tests') continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx?$/.test(name) && readFileSync(p, 'utf8').includes('No such registered app')) hits.push(p)
      }
    }
    walk(sdkDir)
    expect(hits, `a hand-composed rejection wording appeared in the SDK: ${hits.join(', ')}`).toEqual([])
  })
})

/**
 * SH-010 / SH-034 / SH-035: the taskbar button's identity, icon and relaunch action.
 *
 * All three must be read off the doubled window **after the real openAppWindow
 * ran** — this place used to record `window.setAppUserModelId?.(...)`, a method
 * BrowserWindow simply does not have; the optional chain swallowed the failure
 * into a no-op, the test was green while the real machine still fused eight apps
 * into one button (TD-001). The command-line sentence's shape is pinned
 * separately with a pure function, independent of the argv of the test machine.
 */
describe('each app is its own button in the taskbar', () => {
  it('SH-010 the identity carries the app id suffix, and two apps necessarily differ', () => {
    resetWindows()
    openAppWindow('airship-dago')
    const dagogo = lastWindow().appDetails
    expect(dagogo, 'the window never handed an identity to the shell (setAppDetails was not called)').not.toBeNull()
    expect(dagogo!.appId).toBe('dev.xyzwp.airship.airship-dago')

    openAppWindow('airship-ffmpeg')
    const vcp = lastWindow().appDetails!
    expect(vcp.appId).toBe('dev.xyzwp.airship.airship-ffmpeg')
    expect(vcp.appId).not.toBe(dagogo!.appId)
  })

  it('SH-034 the icon handed to the shell is the on-disk one, byte-identical to the in-package copy; a missing one must shout its fallback', () => {
    resetWindows()
    openAppWindow('airship-dago')
    const details = lastWindow().appDetails!
    const inArchive = readArchiveEntry(join(packageFixtureRoot(), 'airship-dago.airship'), WINDOWS_ICON_NAME)
    expect(inArchive, 'the harness package must ship icon.ico, or this scenario pins nothing').not.toBeNull()
    expect(details.appIconPath, 'the shell only recognizes disk paths').toBe(join(FAKE_AIRSHIP, 'icons', 'airship-dago.ico'))
    expect(existsSync(details.appIconPath!)).toBe(true)
    expect(Buffer.compare(readFileSync(details.appIconPath!), Buffer.from(inArchive!))).toBe(0)

    // No icon.ico in the package: the window still opens, the identity is still the app's own — only no icon is handed over, and that fallback has to be shouted
    const manifest = JSON.stringify({
      id: 'noico',
      name: '没图标',
      description: '验图标回落的那一个包',
      schemaVersion: SCHEMA_VERSION,
      sdkVersion: '0.0.0-test'
    })
    const { problems } = registerPackageAt(installRawPackage(packageFixtureRoot(), 'noico.airship', manifest))
    expect(problems, problems.join('\n')).toEqual([])
    openAppWindow('noico')
    const fallback = lastWindow()
    expect(fallback.appDetails!.appIconPath, 'no icon.ico in the package means no icon key should be handed over').toBeUndefined()
    expect(fallback.appDetails!.appId).toBe('dev.xyzwp.airship.noico')
    expect(fallback.options.icon, "the window's own icon falls back to the runtime's master image").toContain(join('assets', 'icon.png'))

    const day = new Date()
    const logFile = join(
      FAKE_AIRSHIP,
      'logs',
      `airship-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.log`
    )
    // 'the package has no icon.ico' is the literal logged by taskbarIdentity.ts — pinned as a pair, both sides moved together
    expect(readFileSync(logFile, 'utf8'), 'the fallback must not pass silently').toContain('the package has no icon.ico')
  })

  it('SH-035 the relaunch action matches the shortcut shape: every segment quoted, display name is the app name from the manifest', () => {
    resetWindows()
    openAppWindow('airship-dago')
    const details = lastWindow().appDetails!
    const archive = join(packageFixtureRoot(), 'airship-dago.airship')
    const command = details.relaunchCommand!
    expect(command.endsWith(`"${archive}"`), `the command line must end with the quoted archive path: ${command}`).toBe(true)
    expect(command, `every segment must be quoted (spaces in paths must not break it apart): ${command}`).toMatch(/^(?:"[^"]*")(?: "[^"]*")+$/)
    expect(details.relaunchDisplayName).toBe(metaOf('airship-dago')!.name)

    // The command line's shape itself is independent of this machine's argv; the pure function pins both variants
    expect(
      relaunchCommandFor({
        execPath: 'C:\\Users\\me\\.airship\\runtime\\airship.exe',
        runtimeDir: null,
        archive: 'C:\\Users\\me\\.airship\\apps\\airship-life-game\\airship-life-game.airship'
      })
    ).toBe(
      '"C:\\Users\\me\\.airship\\runtime\\airship.exe" "C:\\Users\\me\\.airship\\apps\\airship-life-game\\airship-life-game.airship"'
    )
    expect(
      relaunchCommandFor({
        execPath: 'D:\\tools\\electron.exe',
        runtimeDir: 'D:\\repo\\src\\runtime',
        archive: 'D:\\repo\\dist-apps\\airship-life-game.airship'
      })
    ).toBe('"D:\\tools\\electron.exe" "D:\\repo\\src\\runtime" "D:\\repo\\dist-apps\\airship-life-game.airship"')

    expect(runtimeDirFromArgv(['electron.exe', 'src/runtime', 'D:\\pkgs\\airship-life-game.airship'])).toBe(resolve('src/runtime'))
    expect(runtimeDirFromArgv(['airship.exe', 'D:\\pkgs\\airship-life-game.airship']), 'packaged: argv[1] is the archive, that extra segment is not there').toBeNull()
  })
})
