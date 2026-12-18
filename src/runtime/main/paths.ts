import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * One tree: `~/.fluyt` (or `FLUYT_HOME` when set — dev and shot runs isolate there).
 *
 *   ~/.fluyt/
 *     runtime/                       the shared runtime install (Fluyt Runtime.exe)
 *     runtime.json                   the running runtime's version marker ({ "version": "..." })
 *     apps/<id>/                     the installed app directory (laid down by the app installer)
 *     data/<id>/                     the app's userData (settings, browser profile, its files)
 *     icons/<id>.ico                 the taskbar icon handed to the shell
 *     logs/                          the app's own logs (the app writes them; the runtime keeps none)
 */
export function fluytHome(): string {
  const override = process.env.FLUYT_HOME
  return override && override !== '' ? override : join(homedir(), '.fluyt')
}

export const appInstallDir = (id: string): string => join(fluytHome(), 'apps', id)
export const appDataDir = (id: string): string => join(fluytHome(), 'data', id)
export const taskbarIconFile = (id: string): string => join(fluytHome(), 'icons', `${id}.ico`)
