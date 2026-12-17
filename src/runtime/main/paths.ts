import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * One tree: `~/.airship` (or `AIRSHIP_HOME` when set — dev and shot runs isolate there).
 *
 *   ~/.airship/
 *     runtime/                       the shared runtime install (Airship Runtime.exe)
 *     apps/<id>/<id>.airship         the package the app installer placed
 *     apps/<id>/app/                 the extracted runnable app directory
 *     apps/<id>/app.stamp.json       which archive the extracted copy came from
 *     data/<id>/                     the app's userData (settings, browser profile, its files)
 *     icons/<id>.ico                 the taskbar icon handed to the shell
 *     logs/                          the app's own logs (the app writes them; the runtime keeps none)
 */
export function airshipHome(): string {
  const override = process.env.AIRSHIP_HOME
  return override && override !== '' ? override : join(homedir(), '.airship')
}

export const appInstallDir = (id: string): string => join(airshipHome(), 'apps', id)
export const unpackedAppDir = (id: string): string => join(appInstallDir(id), 'app')
export const extractionStamp = (id: string): string => join(appInstallDir(id), 'app.stamp.json')
export const appDataDir = (id: string): string => join(airshipHome(), 'data', id)
export const taskbarIconFile = (id: string): string => join(airshipHome(), 'icons', `${id}.ico`)
