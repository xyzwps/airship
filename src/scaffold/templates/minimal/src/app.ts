import type { AppMeta } from '@airship/contract'

/**
 * The app manifest: everything this app looks like from the outside.
 *
 * Write only "facts about this app itself". The id is not here — its single source of truth is
 * package.json's name, injected into the manifest at packing time; the icon is the one source
 * file at the package root (never in the manifest), and display order is decided by the runtime
 * lexicographically by name (also not the app's call).
 *
 * `name` is the display name shown in the title bar. The scaffold lands it as the id — change it
 * to whatever you want shown; any language works.
 *
 * The backend program is not here either — putting a src/backend.ts alongside is what gives the
 * app a backend (convention).
 */
export const app: AppMeta = {
  name: '__APP_NAME__',
  description: 'One sentence saying what this app does'
}
