import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * One tree: `~/.x-tron` (or `XTRON_HOME` when set — dev and shot runs isolate there).
 *
 *   ~/.x-tron/
 *     runtime/                       the shared runtime install (X-Tron Runtime.exe)
 *     runtime.json                   the running runtime's version marker ({ "version": "..." })
 *     apps/<id>/                     the installed app directory (laid down by the app installer)
 *     data/<id>/                     the app's userData (settings, browser profile, its files)
 *     icons/<id>.ico                 the taskbar icon handed to the shell
 *     logs/                          the app's own logs (the app writes them; the runtime keeps none)
 */
export function xtronHome(): string {
  const override = process.env.XTRON_HOME
  return override && override !== '' ? override : join(homedir(), '.x-tron')
}

export const appInstallDir = (id: string): string => join(xtronHome(), 'apps', id)
export const appDataDir = (id: string): string => join(xtronHome(), 'data', id)
export const taskbarIconFile = (id: string): string => join(xtronHome(), 'icons', `${id}.ico`)
