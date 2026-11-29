import { app, type BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PACKAGE_SUFFIX, WINDOWS_ICON_NAME } from '@airship/contract'
import { log } from './logging'
import { readArchiveEntry } from './packageArchive'
import { taskbarIconFile } from './paths'
import { appUserModelIdFor } from './windowLedger'
import type { InstalledPackage } from './packageRegistry'

/**
 * Taskbar identity: on the taskbar each app is its own button, with its own icon and name
 * (contract: `src/runtime/specs/runtime.md` SH-010 / SH-034 / SH-035).
 *
 * All three pieces below are required, and none of them is on Electron's "window icon" path:
 *
 *   1. **Identity is given per window** — `win.setAppDetails()` internally calls
 *      `ITaskbarList3::SetAppUserModelID`. `app.setAppUserModelId()` is process-level, and eight
 *      apps share one runtime process, so that single call could only ever give one identity.
 *   2. **The icon comes from disk** — the shell reads `appIconPath` only as a filesystem path,
 *      never through asar or `airship://`. So the `icon.ico` at the package root (PK-036, the copy
 *      prepared alongside the source image) is first flattened by the runtime into
 *      `~/.airship/icons/`, written byte-compared: rewritten only when the package changed,
 *      otherwise disk stays untouched.
 *   3. **The command line must match the shortcut** — clicking the pinned taskbar button runs
 *      `relaunchCommand`, which like the shortcut is `airship.exe "<absolute archive path>"`.
 *      A second instance forwards the package path to the live process, so it wakes exactly that
 *      app instead of always opening the first package pointed at.
 */

export interface TaskbarIdentity {
  /** `dev.xyzwp.airship.<id>`: one per app, so each can be pinned and previewed separately */
  appId: string
  /** The ico on disk; null when the package has no `icon.ico` — identities still split, the icon falls back to the runtime's */
  appIconPath: string | null
  relaunchCommand: string
  relaunchDisplayName: string
}

/** Hand the package's `icon.ico` to the disk (rewritten only if the bytes changed), returning a path the shell can read */
export function taskbarIconFor(pkg: InstalledPackage): string | null {
  const raw = readArchiveEntry(pkg.archive, WINDOWS_ICON_NAME)
  if (!raw) {
    log.warn(pkg.meta.id, `the package has no ${WINDOWS_ICON_NAME}: the taskbar icon falls back to the runtime's (the app directory ships its own copy in the package — see PK-036)`)
    return null
  }
  const file = taskbarIconFile(pkg.meta.id)
  const want = Buffer.from(raw)
  if (existsSync(file) && Buffer.compare(readFileSync(file), want) === 0) return file
  writeFileSync(file, want)
  return file
}

/**
 * When unpackaged, electron must be pointed at the runtime directory to start, so the relaunch
 * command line carries that same segment. Packaged, `argv[1]` is the archive itself and the
 * segment is unnecessary (`just start` and the shortcut each stand on their own).
 */
export function runtimeDirFromArgv(argv: readonly string[]): string | null {
  const arg = argv.slice(1).find((a) => !a.startsWith('-') && !a.endsWith(PACKAGE_SUFFIX))
  return arg ? resolve(arg) : null
}

/** The command line shaped like the shortcut: every segment quoted (spaces in a path must not break it apart) */
export function relaunchCommandFor(input: {
  execPath: string
  runtimeDir: string | null
  archive: string
}): string {
  return [input.execPath, ...(input.runtimeDir ? [input.runtimeDir] : []), input.archive]
    .map((part) => `"${part}"`)
    .join(' ')
}

/** The taskbar identity for this app's window */
export function taskbarIdentityFor(pkg: InstalledPackage): TaskbarIdentity {
  return {
    appId: appUserModelIdFor(pkg.meta.id),
    appIconPath: taskbarIconFor(pkg),
    relaunchCommand: relaunchCommandFor({
      execPath: process.execPath,
      runtimeDir: app.isPackaged ? null : runtimeDirFromArgv(process.argv),
      archive: pkg.archive
    }),
    relaunchDisplayName: pkg.meta.name
  }
}

/**
 * Hand the identity to the shell. Windows-only: macOS and Linux have no such taskbar identity,
 * so this call does nothing there — and it does not leave a "looks like it ran" trace either,
 * hence an explicit platform check instead of optional chaining.
 */
export function applyTaskbarIdentity(window: BrowserWindow, identity: TaskbarIdentity): void {
  if (process.platform !== 'win32') return
  const { appIconPath, ...details } = identity
  // relaunchCommand and relaunchDisplayName must be given as a pair; with one missing Electron ignores the whole pair.
  // A missing appIconPath only falls back the icon, it does not affect the identity itself — so the key is omitted rather than set to an empty string.
  window.setAppDetails(appIconPath ? { ...details, appIconPath } : details)
}
