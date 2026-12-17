import { app, type BrowserWindow } from 'electron'

/**
 * Per-app taskbar identity (Windows).
 *
 * All apps run under the shared `Airship Runtime.exe`, so without this every window would group
 * under one taskbar identity with one icon. `win.setAppDetails()` is called per window
 * (browser-window-created hook, before the app's main creates its windows) with the app's
 * own AUMID, its optional `icon.ico` flattened to `~/.airship/icons/<id>.ico`, and a relaunch
 * command shaped like the shortcut (`Airship Runtime.exe "<absolute app directory>"`).
 */

export interface TaskbarIdentityInput {
  id: string
  name: string
  appDir: string
  iconPath: string | null
  /** In unpackaged dev runs (`electron src/runtime <app-dir>`), the runtime directory segment relaunch needs; null when packaged */
  runtimeDir: string | null
}

export function relaunchCommandFor(input: {
  execPath: string
  runtimeDir: string | null
  appDir: string
}): string {
  return [input.execPath, ...(input.runtimeDir ? [input.runtimeDir] : []), input.appDir]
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
      runtimeDir: input.runtimeDir,
      appDir: input.appDir
    }),
    relaunchDisplayName: input.name
  }
  if (input.iconPath) details.appIconPath = input.iconPath
  window.setAppDetails(details)
}
