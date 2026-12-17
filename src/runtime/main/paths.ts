import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * One tree: `~/.airship` (or `AIRSHIP_HOME` when set — dev and shot runs isolate there).
 *
 *   ~/.airship/
 *     runtime/                       the shared runtime install (Airship Runtime.exe)
 *     runtime.json                   the running runtime's version marker ({ "version": "..." })
 *     apps/<id>/                     the installed app directory (laid down by the app installer)
 *     data/<id>/                     the app's userData (settings, browser profile, its files)
 *     icons/<id>.ico                 the taskbar icon handed to the shell
 *     logs/                          the app's own logs (the app writes them; the runtime keeps none)
 */
export function airshipHome(): string {
  const override = process.env.AIRSHIP_HOME
  return override && override !== '' ? override : join(homedir(), '.airship')
}

export const appInstallDir = (id: string): string => join(airshipHome(), 'apps', id)
export const appDataDir = (id: string): string => join(airshipHome(), 'data', id)
export const taskbarIconFile = (id: string): string => join(airshipHome(), 'icons', `${id}.ico`)
