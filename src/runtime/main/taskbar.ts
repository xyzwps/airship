import { app, type BrowserWindow } from 'electron'
import { resolve } from 'node:path'
import { PACKAGE_SUFFIX } from '@airship/contract'

/**
 * Per-app taskbar identity (Windows).
 *
 * All apps run under the shared `Airship Runtime.exe`, so without this every window would group
 * under one taskbar identity with one icon. `win.setAppDetails()` is called per window
 * (browser-window-created hook, before the app's main creates its windows) with the app's
 * own AUMID, its optional `icon.ico` flattened to `~/.airship/icons/<id>.ico`, and a relaunch
 * command shaped like the shortcut (`Airship Runtime.exe "<absolute archive path>"`).
 */

export interface TaskbarIdentityInput {
  id: string
  name: string
  archivePath: string
  iconPath: string | null
}

/**
 * In unpackaged dev runs (`electron src/runtime <archive>`), Electron must be pointed at
 * the runtime directory to start, so the relaunch command keeps that segment. Packaged,
 * argv[1] is the archive itself and the segment is unnecessary.
 */
export function runtimeDirFromArgv(argv: readonly string[]): string | null {
  const arg = argv
    .slice(1)
    .find((a) => !a.startsWith('-') && !a.toLowerCase().endsWith(PACKAGE_SUFFIX))
  return arg ? resolve(arg) : null
}

export function relaunchCommandFor(input: {
  execPath: string
  runtimeDir: string | null
  archive: string
}): string {
  return [input.execPath, ...(input.runtimeDir ? [input.runtimeDir] : []), input.archive]
    .map((part) => `"${part}"`)
    .join(' ')
}

/** Windows-only: other platforms have no such taskbar identity, so this does nothing there */
export function applyTaskbarIdentity(window: BrowserWindow, input: TaskbarIdentityInput): void {
  if (process.platform !== 'win32') return
  const details: Electron.AppDetailsOptions = {
    appId: `dev.xyzwp.airship.${input.id}`,
    relaunchCommand: relaunchCommandFor({
      execPath: process.execPath,
      runtimeDir: app.isPackaged ? null : runtimeDirFromArgv(process.argv),
      archive: input.archivePath
    }),
    relaunchDisplayName: input.name
  }
  if (input.iconPath) details.appIconPath = input.iconPath
  window.setAppDetails(details)
}
